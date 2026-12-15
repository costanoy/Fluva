package com.cyberhat.fluva

import android.app.Activity
import android.util.Log
import androidx.activity.result.ActivityResult
import androidx.activity.result.IntentSenderRequest
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.moduleinstall.InstallStatusListener
import com.google.android.gms.common.moduleinstall.ModuleInstall
import com.google.android.gms.common.moduleinstall.ModuleInstallRequest
import com.google.android.gms.common.moduleinstall.ModuleInstallStatusUpdate
import com.google.mlkit.common.MlKitException
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult
import java.io.File

// Document scanner for the Android app. It uses Google's ML Kit Document
// Scanner on purpose: the scanning screen (edge detection, auto-capture,
// perspective crop, corner adjustment, filters, several pages, gallery import)
// is Google's own and comes from Play services, so there is nothing to
// maintain here and the app needs no CAMERA permission.
//
// The PDF goes back to Rust as a file path in the app's own cache folder, not
// as data: the Android WebView's IPC would carry the bytes as a JSON string.
// Rust reads the file and hands the bytes to the page.
@TauriPlugin
class DocumentScannerPlugin(private val activity: Activity) : Plugin(activity) {
  private companion object {
    const val TAG = "FluvaScanner"
  }

  private val scanner = GmsDocumentScanning.getClient(
    GmsDocumentScannerOptions.Builder()
      .setGalleryImportAllowed(true)
      .setResultFormats(GmsDocumentScannerOptions.RESULT_FORMAT_PDF)
      .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_FULL)
      .build()
  )

  @Command
  fun scan(invoke: Invoke) {
    // The scanner's models and screen are downloaded by Play services on first
    // use, so check for them before launching.
    ModuleInstall.getClient(activity).areModulesAvailable(scanner)
      .addOnSuccessListener { availability ->
        Log.i(TAG, "areModulesAvailable: ${availability.areModulesAvailable()} (status ${availability.availabilityStatus})")
        if (availability.areModulesAvailable()) {
          launch(invoke)
        } else {
          install(invoke)
        }
      }
      .addOnFailureListener { e ->
        Log.e(TAG, "areModulesAvailable failed: ${describe(e)}", e)
        invoke.reject("Google Play services is not available (${describe(e)})", "UNAVAILABLE")
      }
  }

  private fun install(invoke: Invoke) {
    val client = ModuleInstall.getClient(activity)
    // The listener, the success callback and the failure callback can all fire
    // for one install; the invoke must be answered exactly once.
    var done = false
    lateinit var listener: InstallStatusListener
    // A failed download isn't final: getStartScanIntent may fetch what it needs
    // by itself, so try the launch and only then give up.
    val failed = { reason: String ->
      done = true
      client.unregisterListener(listener)
      Log.w(TAG, "download failed ($reason), trying to launch anyway")
      launch(invoke, "The scanner could not be downloaded ($reason)")
    }
    listener = InstallStatusListener { update ->
      val progress = update.progressInfo
      Log.i(
        TAG,
        "install update: state=${update.installState} errorCode=${update.errorCode}" +
          (if (progress != null) " bytes=${progress.bytesDownloaded}/${progress.totalBytesToDownload}" else "")
      )
      if (done) return@InstallStatusListener
      when (update.installState) {
        ModuleInstallStatusUpdate.InstallState.STATE_COMPLETED -> {
          done = true
          client.unregisterListener(listener)
          launch(invoke)
        }
        ModuleInstallStatusUpdate.InstallState.STATE_FAILED,
        ModuleInstallStatusUpdate.InstallState.STATE_CANCELED ->
          failed("module install error ${update.errorCode}, state ${update.installState}")
        else -> {}
      }
    }
    val request = ModuleInstallRequest.newBuilder()
      .addApi(scanner)
      .setListener(listener)
      .build()
    client.installModules(request)
      .addOnSuccessListener { response ->
        Log.i(TAG, "installModules accepted: alreadyInstalled=${response.areModulesAlreadyInstalled()}")
        if (!done && response.areModulesAlreadyInstalled()) {
          done = true
          client.unregisterListener(listener)
          launch(invoke)
        }
      }
      .addOnFailureListener { e ->
        Log.e(TAG, "installModules failed: ${describe(e)}", e)
        if (!done) failed("module install error ${describe(e)}")
      }
  }

  // downloadError is set when the module download failed and this launch is the
  // last resort: if it fails too, the user hears about the download.
  private fun launch(invoke: Invoke, downloadError: String? = null) {
    scanner.getStartScanIntent(activity)
      .addOnSuccessListener { sender ->
        Log.i(TAG, "getStartScanIntent ok, launching the scanner")
        startIntentSenderForResult(invoke, IntentSenderRequest.Builder(sender).build(), "scanResult")
      }
      .addOnFailureListener { e ->
        Log.e(TAG, "getStartScanIntent failed: ${describe(e)}", e)
        if (downloadError != null) {
          invoke.reject("$downloadError; launch: ${describe(e)}", "DOWNLOAD_FAILED")
          return@addOnFailureListener
        }
        val unavailable = e is ApiException ||
          (e is MlKitException && e.errorCode == MlKitException.UNAVAILABLE)
        invoke.reject("The scanner failed (${describe(e)})", if (unavailable) "UNAVAILABLE" else "FAILED")
      }
  }

  // Exception class, error code and message, for logcat and for the alert the
  // user sees.
  private fun describe(e: Exception): String {
    val code = when (e) {
      is ApiException -> " code ${e.statusCode}"
      is MlKitException -> " code ${e.errorCode}"
      else -> ""
    }
    return "${e.javaClass.simpleName}$code: ${e.message}"
  }

  @ActivityCallback
  fun scanResult(invoke: Invoke, result: ActivityResult) {
    if (result.resultCode != Activity.RESULT_OK) {
      invoke.resolve(JSObject().apply { put("cancelled", true) })
      return
    }
    try {
      val pdf = GmsDocumentScanningResult.fromActivityResultIntent(result.data)?.pdf
      if (pdf == null) {
        invoke.reject("The scanner returned no PDF", "FAILED")
        return
      }
      val folder = File(activity.cacheDir, "fluva-scans")
      folder.mkdirs()
      // A previous scan the page never collected is just clutter.
      folder.listFiles()?.forEach { it.delete() }
      val file = File(folder, "scan-${System.currentTimeMillis()}.pdf")
      val input = activity.contentResolver.openInputStream(pdf.uri)
        ?: throw IllegalStateException("Could not open the scanned PDF")
      input.use { source -> file.outputStream().use { target -> source.copyTo(target) } }
      invoke.resolve(JSObject().apply {
        put("path", file.absolutePath)
        put("pages", pdf.pageCount)
      })
    } catch (e: Exception) {
      invoke.reject(e.message ?: "Could not read the scanned PDF", "FAILED")
    }
  }
}

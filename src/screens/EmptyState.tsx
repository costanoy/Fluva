import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Button } from '../components/Button';
import { Footer } from '../components/Footer';
import { Icon, type IconName } from '../components/Icon';
import { Logo, RisoHeading } from '../components/Logo';
import { SiteHeader } from '../components/SiteHeader';
import { useApp } from '../state/AppContext';
import type { FileRejection } from '../state/appTypes';
import { formatBytes } from '../pdf/loader';
import { t, type TranslationKey } from '../i18n/translations';
import { canEncodeWebp } from '../pdf/render';
import { APP_DOWNLOAD_URL, CAN_DOWNLOAD_APP, CAN_SCAN, scanDocument, scanError } from '../pdf/scanner';
import '../styles/empty-state.css';

type ConvertTarget = 'pdf' | 'png' | 'jpg' | 'webp';

const CONVERT_TARGETS: Array<{ key: ConvertTarget; label: string }> = [
  { key: 'pdf', label: 'PDF' },
  { key: 'png', label: 'PNG' },
  { key: 'jpg', label: 'JPG' },
  { key: 'webp', label: 'WebP' },
];

/** What Fluva can already do — kept to the real toolbar/export feature set,
 * nothing aspirational. Tints alternate green/pink as in the design. */
const FEATURES: Array<{ icon: IconName; labelKey: TranslationKey; subKey?: TranslationKey; tone: 'green' | 'pink' }> = [
  { icon: 'edit', labelKey: 'home.featureEdit', tone: 'green' },
  { icon: 'merge', labelKey: 'home.featureMerge', tone: 'pink' },
  { icon: 'split', labelKey: 'home.featureSplit', tone: 'green' },
  { icon: 'compress', labelKey: 'home.featureCompress', tone: 'pink' },
  { icon: 'rotate', labelKey: 'home.featureRotate', tone: 'pink' },
  { icon: 'watermark', labelKey: 'home.featureWatermark', tone: 'green' },
  { icon: 'convert', labelKey: 'home.featureConvert', tone: 'pink' },
  { icon: 'sign', labelKey: 'home.featureSign', subKey: 'home.featureSignSub', tone: 'green' },
];

const SHEET_EXT = /^(xlsx?|xlsm|ods|csv|numbers)$/;
const DOC_EXT = /^(docx?|odt|rtf|txt|pages|md)$/;
const SLIDES_EXT = /^(pptx?|odp|key)$/;
const IMAGE_EXT = /^(heic|heif|tiff?|svg|ico|raw|jxl)$/;

function rejectionText(r: FileRejection): { title: string; body: string } {
  if (r.kind === 'size') {
    return { title: t('home.tooLargeTitle'), body: t('home.tooLargeBody', { name: r.name, size: formatBytes(r.size) }) };
  }
  const dot = r.name.lastIndexOf('.');
  const ext = dot > 0 ? r.name.slice(dot + 1).toLowerCase() : '';
  const title = ext ? t('home.badTypeTitle', { ext }) : t('home.badTypeTitleNoExt');
  if (IMAGE_EXT.test(ext)) return { title, body: t('home.badTypeBodyImage', { what: t('home.kindImage') }) };
  const what = SHEET_EXT.test(ext)
    ? t('home.kindSheet')
    : DOC_EXT.test(ext)
      ? t('home.kindDocument')
      : SLIDES_EXT.test(ext)
        ? t('home.kindPresentation')
        : t('home.kindFile');
  return { title, body: t('home.badTypeBodyPdf', { what }) };
}

function Alert({ title, body, onClose }: { title: string; body: string; onClose?: () => void }) {
  return (
    <div className="alert" role="alert">
      <span className="alert-mark" aria-hidden="true">
        !
      </span>
      <div className="alert-body">
        <div className="alert-title">{title}</div>
        <div className="alert-text">{body}</div>
      </div>
      {onClose && (
        <button className="alert-close" aria-label={t('home.dismiss')} onClick={onClose}>
          <Icon name="close" size={18} strokeWidth={2.4} />
        </button>
      )}
    </div>
  );
}

/** Android app only: opens the native document scanner; the scanned PDF then
 * goes through addFiles like any picked file. A separate button, not inside
 * the dropzone, which is itself a click target for the file picker. */
function ScanCard() {
  const { actions } = useApp();
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The first run makes Google Play download the scanner, which can take a
  // while: after a beat, say so instead of looking frozen.
  useEffect(() => {
    if (!busy) {
      setSlow(false);
      return;
    }
    const id = window.setTimeout(() => setSlow(true), 2500);
    return () => window.clearTimeout(id);
  }, [busy]);

  const start = async () => {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const file = await scanDocument();
      if (file) await actions.addFiles([file]);
    } catch (err) {
      const { kind, detail } = scanError(err);
      setError(
        kind === 'unavailable'
          ? t('scan.errorUnavailable')
          : kind === 'download'
            ? t('scan.errorDownload')
            : kind === 'tooLarge'
              ? t('scan.errorTooLarge')
              : t('scan.errorFailed', { detail: detail || '?' }),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="scan-block">
      <p className="scan-note">
        <svg className="scan-note-arrow" width="40" height="34" viewBox="0 0 40 34" fill="none" stroke="var(--ink-pink)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M37 9 C 26 3, 13 7, 12 27" />
          <path d="M6.5 21.5 L12 28.5 L17.5 21.5" />
        </svg>
        <span className="scan-note-text">
          {t('scan.note')}
          <Icon name="heart" size={16} className="scan-note-heart" />
        </span>
      </p>
      <button type="button" className="scan-card" disabled={busy} aria-busy={busy} onClick={() => void start()}>
        <span className="scan-card-icon halftone-pink" aria-hidden="true">
          <Icon name="scan" size={28} />
          {busy && <span className="scan-card-beam" />}
        </span>
        <span className="scan-card-text">
          <span className="scan-card-name">{t('scan.title')}</span>
          <span className="scan-card-sub" aria-live="polite">
            {busy ? (slow ? t('scan.slow') : t('scan.opening')) : t('scan.sub')}
          </span>
        </span>
        {!busy && <Icon name="chevronRight" size={20} />}
      </button>
      {error && <Alert title={t('scan.errorTitle')} body={error} onClose={() => setError(null)} />}
    </div>
  );
}

/** Website on an Android phone only: offers the signed APK. Same look as the
 * scan card, but a real link so the browser downloads it. */
function AppDownloadCard() {
  return (
    <a className="scan-card app-download" href={APP_DOWNLOAD_URL} download="Fluva.apk" type="application/vnd.android.package-archive">
      <span className="scan-card-icon halftone-green" aria-hidden="true">
        <Icon name="download" size={28} />
      </span>
      <span className="scan-card-text">
        <span className="scan-card-name">{t('appDownload.title')}</span>
        <span className="scan-card-sub">{t('appDownload.sub')}</span>
      </span>
      <Icon name="chevronRight" size={20} />
    </a>
  );
}

function hasFiles(e: DragEvent): boolean {
  return !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');
}

export function EmptyState() {
  const { state, actions } = useApp();
  const [dragOver, setDragOver] = useState(false);
  const [converting, setConverting] = useState(false);
  const [target, setTarget] = useState<ConvertTarget>('pdf');
  const dragDepth = useRef(0);

  // Arrastar um arquivo sobre qualquer parte da janela já mostra "Solte para
  // abrir" — e soltar em qualquer lugar abre, em vez de o navegador trocar a
  // página pelo arquivo.
  useEffect(() => {
    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current += 1;
      setDragOver(true);
    };
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
    };
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDragOver(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current = 0;
      setDragOver(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length) actions.addFiles(files);
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [actions]);

  const hasQueue = state.queue.length > 0;
  const rejections = state.fileRejections;
  const hasProblem = rejections.length > 0;
  const pick = (e?: MouseEvent) => {
    e?.stopPropagation();
    void actions.pickFiles();
  };

  // "Fluva: editor de PDF…": o nome da marca vai em verde, o resto em grafite.
  const [brand, ...tagline] = t('home.pageTitle').split(':');

  // With files picked, what to do with them waits big at the bottom of the
  // screen, in the middle — as it does in the reader for a single file.
  const choosing = hasQueue && !converting;

  return (
    <div className={`home grain${choosing ? ' home-choosing' : ''}`}>
      {/* Cabeçalho, título e a caixa de envio cabem juntos na primeira tela,
          sem rolar: a caixa ocupa a altura que sobrar. */}
      <div className="home-fold">
      <SiteHeader showToolsLink />

      <section className="home-hero">
        <RisoHeading as="h1" className="home-title" shadowText={t('home.pageTitle')} offset={[3, 2]}>
          <span className="home-title-accent">{brand}</span>:{tagline.join(':')}
        </RisoHeading>
        <div className="home-art" aria-hidden="true">
          <div className="home-art-dots" />
          <div className="home-art-pink" />
          <Logo width={132} className="home-art-logo" />
        </div>
      </section>

      <div className="home-drop-wrap">
        {dragOver ? (
          <div className="dropzone dropzone-over">
            <div className="dropzone-over-dots" />
            <div className="dropzone-over-card">
              <div className="doc-card-line" />
              <div className="doc-card-line" style={{ width: '70%' }} />
              <div className="doc-card-tag">PDF</div>
            </div>
            <RisoHeading as="div" className="dropzone-over-title" shadowText={t('home.dropToOpen')} offset={[4, 3]} shadowColor="var(--ink-green)">
              {t('home.dropToOpen')}
            </RisoHeading>
          </div>
        ) : (
          <div
            className={`dropzone${hasProblem ? ' dropzone-problem' : ''}`}
            role="button"
            tabIndex={0}
            aria-label={t('home.dropzoneTitle')}
            onClick={() => pick()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                pick();
              }
            }}
          >
            {hasProblem ? (
              rejections.map((r) => {
                const { title, body } = rejectionText(r);
                return <Alert key={r.id} title={title} body={body} />;
              })
            ) : (
              <div className="dropzone-icon">
                <Icon name="upload" size={34} />
              </div>
            )}
            <div className={hasProblem ? 'dropzone-title dropzone-title-sm' : 'dropzone-title'}>
              <span className="only-desktop">{t('home.dropzoneTitle')}</span>
              <span className="only-mobile">{t('home.dropzoneTitleTouch')}</span>
            </div>
            <div className="dropzone-sub">{t('home.dropzoneSub')}</div>
            <button className="btn btn-primary btn-lg dropzone-btn" tabIndex={-1} onClick={pick}>
              {hasProblem ? t('home.chooseAnother') : t('home.selectFiles')}
            </button>
          </div>
        )}

        {CAN_SCAN && <ScanCard />}
        {CAN_DOWNLOAD_APP && <AppDownloadCard />}

        {state.error && <Alert title={t('home.errorTitle')} body={state.error} onClose={actions.clearError} />}

        {hasQueue && (
          <div className="queue-card">
            <div className="queue-card-head">
              <span>{t('home.selectedFiles')}</span>
              <button className="link-btn" onClick={() => pick()}>
                {t('home.addMore')}
              </button>
            </div>
            {state.queue.map((item) => (
              <div className="queue-row" key={item.id}>
                <span className={`format-tag ${item.kind === 'pdf' ? 'format-tag-green' : 'format-tag-pink'}`}>
                  {item.kind === 'pdf' ? 'PDF' : item.name.split('.').pop()?.toUpperCase().slice(0, 4) || 'IMG'}
                </span>
                <span className="queue-row-name">{item.name}</span>
                <span className="queue-row-size">{formatBytes(item.size)}</span>
                <button className="alert-close" aria-label={t('home.remove', { name: item.name })} onClick={() => actions.removeQueued(item.id)}>
                  <Icon name="close" size={18} strokeWidth={2.4} />
                </button>
              </div>
            ))}

            {converting && (
              <div className="queue-actions">
                <div className="convert-box">
                  <div className="eyebrow">{t('home.convertAllTo')}</div>
                  <div className="seg-group convert-seg">
                    {CONVERT_TARGETS.filter((opt) => opt.key !== 'webp' || canEncodeWebp()).map((opt) => (
                      <button key={opt.key} aria-pressed={opt.key === target} onClick={() => setTarget(opt.key)}>
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <div className="queue-actions-row">
                    <Button onClick={() => setConverting(false)}>{t('home.cancel')}</Button>
                    <Button
                      variant="primary"
                      disabled={!!state.busy}
                      onClick={async () => {
                        await actions.convertQueue(target);
                        setConverting(false);
                      }}
                    >
                      <Icon name="download" size={18} />
                      {state.busy ? state.busy.label : t('home.convertAndDownload')}
                    </Button>
                  </div>
                </div>
              </div>
            )}
            {state.busy && (
              <div className="queue-busy" role="status">
                {state.busy.label}
                {state.busy.total ? ` ${state.busy.done ?? 0} / ${state.busy.total}` : ''}
              </div>
            )}
          </div>
        )}

      </div>
      </div>

      {choosing && (
        <div className="queue-choices">
          <button className="btn btn-secondary queue-choice" onClick={() => setConverting(true)} disabled={!!state.busy}>
            <Icon name="convert" size={22} />
            {t('home.changeFormat')}
          </button>
          <button className="btn btn-primary queue-choice" onClick={actions.openQueue} disabled={!!state.busy}>
            <Icon name="pencil" size={22} />
            {t('home.edit')}
          </button>
        </div>
      )}

      <section className="home-tools" id="ferramentas">
        <RisoHeading as="h2" className="home-tools-title" shadowText={t('home.featuresTitle')}>
          {t('home.featuresTitle')}
        </RisoHeading>
        <div className="tool-grid">
          {FEATURES.map(({ icon, labelKey, subKey, tone }) => (
            <button className="tool-card" key={labelKey} onClick={() => pick()}>
              <span className={`tool-card-icon halftone-${tone}`}>
                <Icon name={icon} size={30} />
              </span>
              <span className="tool-card-text">
                <span className="tool-card-name">{t(labelKey)}</span>
                {subKey && <span className="tool-card-sub only-desktop">{t(subKey)}</span>}
              </span>
            </button>
          ))}
        </div>
      </section>

      <Footer />
    </div>
  );
}

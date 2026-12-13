import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Check,
  ExternalLink,
  Link2,
  LoaderCircle,
  LocateFixed,
  MapPin,
  Maximize2,
  X,
} from 'lucide-react';
import { buildGoogleMapsUrl, parseLocationInput } from '../lib/location-parser';

type Coordinates = { latitude: string; longitude: string };
type Feedback = { tone: 'info' | 'success' | 'error'; text: string } | null;

const tileUrl =
  import.meta.env.VITE_MAP_TILE_URL ||
  'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const attribution =
  import.meta.env.VITE_MAP_ATTRIBUTION ||
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

function LeafletCanvas({
  coordinates,
  onChoose,
  editable,
  scrollWheelZoom = false,
  className = 'location-map',
  ariaLabel = 'خريطة اختيار موقع المطعم',
  ariaDescribedBy,
  onTileError,
}: {
  coordinates: Coordinates;
  onChoose: (point: Coordinates) => void;
  editable: boolean;
  scrollWheelZoom?: boolean;
  className?: string;
  ariaLabel?: string;
  ariaDescribedBy?: string;
  onTileError?: (redraw: () => void) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const tilesRef = useRef<L.TileLayer | null>(null);
  const editableRef = useRef(editable);
  const onChooseRef = useRef(onChoose);
  const onTileErrorRef = useRef(onTileError);
  editableRef.current = editable;
  onChooseRef.current = onChoose;
  onTileErrorRef.current = onTileError;

  useEffect(() => {
    if (!container.current) return;
    const map = L.map(container.current, {
      scrollWheelZoom,
      worldCopyJump: true,
      zoomAnimation: false,
      fadeAnimation: false,
      markerZoomAnimation: false,
    }).setView([20, 0], 2);
    mapRef.current = map;
    const tiles = L.tileLayer(tileUrl, {
      attribution,
      maxZoom: 19,
      referrerPolicy: 'strict-origin-when-cross-origin',
    }).addTo(map);
    tilesRef.current = tiles;
    tiles.on('tileerror', () => {
      onTileErrorRef.current?.(() => tilesRef.current?.redraw());
    });
    map.on('click', (event: L.LeafletMouseEvent) => {
      if (!editableRef.current) return;
      const point = event.latlng.wrap();
      onChooseRef.current({
        latitude: Math.max(-90, Math.min(90, point.lat)).toFixed(7),
        longitude: point.lng.toFixed(7),
      });
    });
    const observer = new ResizeObserver(() =>
      map.invalidateSize({ pan: false }),
    );
    observer.observe(container.current);
    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      tilesRef.current = null;
    };
  }, [scrollWheelZoom]);

  useEffect(() => {
    const marker = markerRef.current;
    if (!marker) return;
    if (editable) marker.dragging?.enable();
    else marker.dragging?.disable();
    const element = marker.getElement();
    if (element) {
      element.title = editable
        ? 'موقع المطعم — اسحب الدبوس أو حرّكه بمفاتيح الأسهم'
        : 'موقع المطعم المحفوظ';
      element.tabIndex = editable ? 0 : -1;
    }
  }, [editable]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const latitude = Number(coordinates.latitude);
    const longitude = Number(coordinates.longitude);
    if (
      !coordinates.latitude.trim() ||
      !coordinates.longitude.trim() ||
      !Number.isFinite(latitude) ||
      Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) ||
      Math.abs(longitude) > 180
    ) {
      markerRef.current?.remove();
      markerRef.current = null;
      return;
    }
    const point = L.latLng(latitude, longitude);
    const hadMarker = Boolean(markerRef.current);
    if (!markerRef.current) {
      const marker = L.marker(point, {
        draggable: editableRef.current,
        keyboard: editableRef.current,
        title: editableRef.current
          ? 'موقع المطعم — اسحب الدبوس أو حرّكه بمفاتيح الأسهم'
          : 'موقع المطعم المحفوظ',
        icon: L.divIcon({
          className: 'location-marker',
          html: '<svg viewBox="0 0 32 40" aria-hidden="true"><path d="M16 39C12 33 1 22 1 16a15 15 0 1 1 30 0c0 6-11 17-15 23Z"/><circle cx="16" cy="16" r="5"/></svg>',
          iconSize: [32, 40],
          iconAnchor: [16, 40],
        }),
      }).addTo(map);
      markerRef.current = marker;
      const choose = (position: L.LatLng) => {
        if (!editableRef.current) return;
        const next = position.wrap();
        onChooseRef.current({
          latitude: Math.max(-90, Math.min(90, next.lat)).toFixed(7),
          longitude: next.lng.toFixed(7),
        });
      };
      marker.on('dragend', () => choose(marker.getLatLng()));
      marker.getElement()?.addEventListener('keydown', (event) => {
        const offsets: Record<string, [number, number]> = {
          ArrowLeft: [-10, 0],
          ArrowRight: [10, 0],
          ArrowUp: [0, -10],
          ArrowDown: [0, 10],
        };
        const offset = offsets[event.key];
        if (!offset) return;
        L.DomEvent.stop(event);
        choose(
          map.containerPointToLatLng(
            map.latLngToContainerPoint(marker.getLatLng()).add(offset),
          ),
        );
      });
    } else markerRef.current.setLatLng(point);
    const targetZoom = hadMarker ? map.getZoom() : 16;
    map.setView(point, targetZoom, { animate: false });
  }, [coordinates.latitude, coordinates.longitude]);

  return (
    <div
      ref={container}
      className={className}
      role="region"
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
      dir="ltr"
    />
  );
}

function ExpandedLocationModal({
  coordinates,
  editable,
  locating,
  feedback,
  onLocate,
  onConfirm,
  onClose,
}: {
  coordinates: Coordinates;
  editable: boolean;
  locating: boolean;
  feedback: Feedback;
  onLocate: (onPoint: (point: Coordinates) => void) => void;
  onConfirm: (point: Coordinates) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [draft, setDraft] = useState<Coordinates>(coordinates);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
      if (dialog.open) dialog.close();
    };
  }, []);

  const googleUrl = buildGoogleMapsUrl(draft.latitude, draft.longitude);
  const hasCoords = Boolean(draft.latitude.trim() && draft.longitude.trim());

  return createPortal(
    <dialog
      ref={ref}
      className="dialog location-modal"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <header className="location-modal-head">
        <div className="location-modal-title">
          <MapPin size={20} aria-hidden="true" />
          <div>
            <h2 id={titleId}>تحديد موقع المطعم على الخريطة</h2>
            <p>
              {editable
                ? 'اضغط في أي مكان على الخريطة أو اسحب الدبوس، ويمكنك التكبير بعجلة الماوس.'
                : 'عرض موقع المطعم المحفوظ بالحجم الكامل.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label="إغلاق الخريطة الموسّعة"
          onClick={onClose}
        >
          <X size={20} />
        </button>
      </header>

      <div className="location-modal-bar">
        <div className="location-actions">
          {editable && (
            <button
              type="button"
              className="loc-btn is-primary"
              disabled={locating}
              onClick={() => onLocate(setDraft)}
            >
              {locating ? (
                <LoaderCircle size={16} className="spin" aria-hidden="true" />
              ) : (
                <LocateFixed size={16} aria-hidden="true" />
              )}
              <span>
                {locating ? 'جارٍ تحديد موقعك…' : 'تحديد موقعي الحالي'}
              </span>
            </button>
          )}
          <a
            className="loc-btn"
            href={googleUrl}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
          >
            <ExternalLink size={15} aria-hidden="true" />
            <span>فتح في خرائط جوجل</span>
          </a>
        </div>
        {hasCoords && (
          <span className="location-coords-pill" dir="ltr">
            {draft.latitude}, {draft.longitude}
          </span>
        )}
      </div>

      {feedback && (
        <div
          className={`location-feedback is-${feedback.tone}`}
          aria-live="polite"
        >
          {feedback.text}
        </div>
      )}

      <div className="location-modal-stage">
        <LeafletCanvas
          coordinates={draft}
          onChoose={setDraft}
          editable={editable}
          scrollWheelZoom
          className="location-map location-map-expanded"
          ariaLabel="خريطة اختيار موقع المطعم بالحجم الكامل"
        />
      </div>

      <footer className="location-modal-foot">
        {editable ? (
          <>
            <button
              type="button"
              className="button primary"
              onClick={() => onConfirm(draft)}
            >
              <Check size={17} aria-hidden="true" />
              تأكيد الموقع
            </button>
            <button
              type="button"
              className="button secondary"
              onClick={onClose}
            >
              إلغاء
            </button>
          </>
        ) : (
          <button type="button" className="button secondary" onClick={onClose}>
            إغلاق
          </button>
        )}
      </footer>
    </dialog>,
    document.body,
  );
}

export function LocationMap({
  coordinates,
  onChoose,
  editable = true,
  showTools = false,
}: {
  coordinates: Coordinates;
  onChoose: (point: Coordinates) => void;
  editable?: boolean;
  showTools?: boolean;
}) {
  const [tileError, setTileError] = useState(false);
  const redrawRef = useRef<(() => void) | null>(null);
  const [locating, setLocating] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [expanded, setExpanded] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const stopLocateRef = useRef<() => void>(() => {});

  const stopLocating = useCallback(() => {
    stopLocateRef.current();
    stopLocateRef.current = () => {};
    setLocating(false);
  }, []);

  useEffect(() => stopLocating, [stopLocating]);

  useEffect(() => {
    if (!editable) stopLocating();
  }, [editable, stopLocating]);

  const handleChoose = useCallback(
    (point: Coordinates) => {
      stopLocating();
      onChoose(point);
    },
    [onChoose, stopLocating],
  );

  const requestCurrentLocation = useCallback(
    (applyPoint: (point: Coordinates) => void) => {
      if (!editable) return;
      stopLocating();
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        setFeedback({
          tone: 'error',
          text: 'تحديد الموقع غير مدعوم في هذا المتصفح. اختر النقطة على الخريطة أو الصق الإحداثيات من خرائط جوجل.',
        });
        return;
      }

      let active = true;
      let bestAccuracy = Infinity;
      const sub: { id?: number } = {};
      const cleanup = () => {
        active = false;
        if (sub.id !== undefined) navigator.geolocation.clearWatch(sub.id);
        window.clearTimeout(timer);
      };
      const timer = window.setTimeout(() => {
        cleanup();
        setLocating(false);
        if (!Number.isFinite(bestAccuracy)) {
          setFeedback({
            tone: 'error',
            text: 'استغرق تحديد الموقع وقتًا أطول من المعتاد. تأكد من تفعيل الموقع في جهازك وحاول مجددًا.',
          });
        }
      }, 15000);

      stopLocateRef.current = cleanup;
      setLocating(true);
      setFeedback({
        tone: 'info',
        text: 'جارٍ تحديد موقعك الحالي وتحسين الدقة…',
      });

      sub.id = navigator.geolocation.watchPosition(
        ({ coords }) => {
          if (
            !active ||
            !Number.isFinite(coords.latitude) ||
            Math.abs(coords.latitude) > 90 ||
            !Number.isFinite(coords.longitude) ||
            Math.abs(coords.longitude) > 180
          ) {
            return;
          }
          const accuracy =
            Number.isFinite(coords.accuracy) && coords.accuracy >= 0
              ? coords.accuracy
              : 1000;
          if (accuracy >= bestAccuracy) return;
          bestAccuracy = accuracy;
          applyPoint({
            latitude: coords.latitude.toFixed(7),
            longitude: coords.longitude.toFixed(7),
          });
          setFeedback({
            tone: 'success',
            text: `تم تحديد موقعك الحالي (بدقة نحو ${Math.max(1, Math.ceil(accuracy))} متر). راجع الدبوس على الخريطة ثم احفظ التعديلات.`,
          });
          if (accuracy <= 35) {
            cleanup();
            setLocating(false);
          }
        },
        (err) => {
          if (!active) return;
          cleanup();
          setLocating(false);
          if (Number.isFinite(bestAccuracy)) return;
          setFeedback({
            tone: 'error',
            text:
              err.code === 1
                ? 'إذن الموقع مرفوض في المتصفح. اسمح بالوصول للموقع أو اختر موقع المطعم من الخريطة أو خرائط جوجل.'
                : 'تعذّر تحديد موقعك الحالي. يمكنك الضغط على الخريطة أو لصق الموقع من خرائط جوجل.',
          });
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
      );

      if (!active && sub.id !== undefined) {
        navigator.geolocation.clearWatch(sub.id);
      }
    },
    [editable, stopLocating],
  );

  const applyPastedLocation = () => {
    const parsed = parseLocationInput(pasteText);
    if (parsed.kind === 'ok') {
      handleChoose({
        latitude: parsed.latitude,
        longitude: parsed.longitude,
      });
      setPasteText('');
      setPasteOpen(false);
      setFeedback({
        tone: 'success',
        text: 'تم تطبيق الموقع بنجاح. راجع الدبوس على الخريطة ثم اضغط «حفظ بيانات المطعم».',
      });
      return;
    }
    if (parsed.kind === 'short_link') {
      setFeedback({
        tone: 'error',
        text: 'لروابط خرائط جوجل المختصرة: افتح الرابط في المتصفح ثم اضغط كليك يمين على موقع المطعم وانسخ الإحداثيات والصقها هنا.',
      });
      return;
    }
    setFeedback({
      tone: 'error',
      text: 'تعذّر قراءة الإحداثيات. الصق رابط خرائط جوجل الكامل أو الإحداثيات بصيغة: 30.5965, 32.2723',
    });
  };

  const googleMapsUrl = buildGoogleMapsUrl(
    coordinates.latitude,
    coordinates.longitude,
  );

  return (
    <div className="location-picker full">
      {showTools ? (
        <div className="location-toolbar">
          <div className="location-toolbar-top">
            <p id="location-map-help">
              {editable
                ? 'حدد موقع المطعم بالضغط على الخريطة أو سحب الدبوس، أو استخدم أزرار التحديد السريع.'
                : 'موقع المطعم المحفوظ على الخريطة. التعديل غير متاح حاليًا.'}
            </p>
            <div
              className="location-actions"
              role="group"
              aria-label="أدوات تحديد موقع المطعم"
            >
              {editable && (
                <button
                  type="button"
                  className="loc-btn is-primary"
                  disabled={locating}
                  onClick={() => requestCurrentLocation(onChoose)}
                >
                  {locating ? (
                    <LoaderCircle
                      size={15}
                      className="spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <LocateFixed size={15} aria-hidden="true" />
                  )}
                  <span>{locating ? 'جارٍ التحديد…' : 'موقعي الحالي'}</span>
                </button>
              )}
              {editable && (
                <button
                  type="button"
                  className="loc-btn"
                  onClick={() => setExpanded(true)}
                >
                  <Maximize2 size={15} aria-hidden="true" />
                  <span>توسيع الخريطة</span>
                </button>
              )}
              <a
                className="loc-btn"
                href={googleMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
              >
                <ExternalLink size={15} aria-hidden="true" />
                <span>فتح في خرائط جوجل</span>
              </a>
              {editable && (
                <button
                  type="button"
                  className={'loc-btn' + (pasteOpen ? ' is-open' : '')}
                  aria-expanded={pasteOpen}
                  onClick={() => {
                    setPasteOpen((open) => !open);
                    setFeedback(null);
                  }}
                >
                  <Link2 size={15} aria-hidden="true" />
                  <span>لصق من خرائط جوجل</span>
                </button>
              )}
            </div>
          </div>

          {editable && pasteOpen && (
            <div className="location-paste-bar">
              <input
                type="text"
                dir="ltr"
                value={pasteText}
                aria-label="رابط خرائط جوجل أو الإحداثيات"
                placeholder="الصق رابط خرائط جوجل أو الإحداثيات (مثال: 30.5965, 32.2723)"
                onChange={(event) => setPasteText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    applyPastedLocation();
                  }
                }}
              />
              <button
                type="button"
                className="button compact-sm primary"
                disabled={!pasteText.trim()}
                onClick={applyPastedLocation}
              >
                تطبيق الموقع
              </button>
            </div>
          )}

          {feedback && (
            <div
              className={`location-feedback is-${feedback.tone}`}
              aria-live="polite"
            >
              {feedback.text}
            </div>
          )}
        </div>
      ) : (
        <p id="location-map-help">
          {editable
            ? 'راجع موقع المطعم على الخريطة. اضغط لاختيار نقطة أو اسحب الدبوس؛ الإحداثيات تتحدّث تلقائيًا. يمكنك تحريك الدبوس بمفاتيح الأسهم أيضًا.'
            : 'موقع المطعم المحفوظ على الخريطة. التعديل غير متاح حاليًا.'}
        </p>
      )}

      <LeafletCanvas
        coordinates={coordinates}
        onChoose={handleChoose}
        editable={editable}
        ariaDescribedBy="location-map-help"
        onTileError={(redraw) => {
          redrawRef.current = redraw;
          setTileError(true);
        }}
      />

      {tileError && (
        <div className="location-map-error" aria-live="polite">
          <p>
            تعذّر تحميل بعض أجزاء الخريطة. تحقّق من الاتصال أو أدخل الإحداثيات
            يدويًا.
          </p>
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setTileError(false);
              redrawRef.current?.();
            }}
          >
            إعادة تحميل الخريطة
          </button>
        </div>
      )}

      {showTools && expanded && (
        <ExpandedLocationModal
          coordinates={coordinates}
          editable={editable}
          locating={locating}
          feedback={feedback}
          onLocate={requestCurrentLocation}
          onConfirm={(point) => {
            handleChoose(point);
            setExpanded(false);
            setFeedback({
              tone: 'success',
              text: 'تم تحديث الموقع من الخريطة الموسّعة. اضغط «حفظ بيانات المطعم» لاعتماده.',
            });
          }}
          onClose={() => {
            stopLocating();
            setExpanded(false);
          }}
        />
      )}
    </div>
  );
}

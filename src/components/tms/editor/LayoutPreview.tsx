import { useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ScanText } from "lucide-react";
import { tenantKey, useTenant } from "@/lib/tenant";
import { fetchAssets } from "@/lib/content/assets";
import { pseudoLocalize } from "@/lib/content/pseudo";
import { isRtl } from "@/lib/locales";

type Props = {
  keyId: string;
  locale: string;
  source: string;
  sourceLocale: string;
  value: string;
  onChange: (value: string) => void;
  canEdit: boolean;
};

export function LayoutPreview(props: Props) {
  const [open, setOpen] = useState(false);
  const { current } = useTenant();
  return (
    <div>
      <button
        type="button"
        className="inline-flex items-center gap-1.5 text-xs text-primary hover:underline"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <ScanText size={15} />
        Layout preview
      </button>
      {open && current && (
        <Canvas
          key={JSON.stringify([current.id, props.keyId, props.locale])}
          {...props}
          orgId={current.id}
        />
      )}
    </div>
  );
}

function Canvas({
  orgId,
  keyId,
  locale,
  source,
  sourceLocale,
  value,
  onChange,
  canEdit,
}: Props & { orgId: string }) {
  const {
    data = [],
    isError,
    refetch,
  } = useQuery({ queryKey: tenantKey("assets", orgId, keyId), queryFn: () => fetchAssets(keyId) });
  const images = data.filter((asset) => asset.url);
  const [selected, select] = useState<string>();
  const image = selected === undefined ? images[0] : images.find((asset) => asset.id === selected);
  const [width, setWidth] = useState(65);
  const [x, setX] = useState(50);
  const [y, setY] = useState(50);
  const [rows, setRows] = useState(1);
  const [expand, setExpand] = useState(false);
  const text = expand ? pseudoLocalize(value || source) : value;
  const field = useRef<HTMLTextAreaElement>(null);
  const original = useRef<HTMLSpanElement>(null);
  const translated = useRef<HTMLSpanElement>(null);
  const [status, setStatus] = useState("");
  useLayoutEffect(() => {
    const box = field.current!;
    const a = original.current!;
    const b = translated.current!;
    function measure() {
      if (!box.clientWidth) return;
      const overflow = box.scrollHeight > box.clientHeight || box.scrollWidth > box.clientWidth;
      const base = a.getBoundingClientRect().width;
      const delta = base ? Math.round(100 * (b.getBoundingClientRect().width / base - 1)) : 0;
      const comparison =
        base && text
          ? delta === 0
            ? " · Same width as source"
            : " · " + Math.abs(delta) + "% " + (delta > 0 ? "wider" : "narrower") + " than source"
          : "";
      setStatus(
        !text ? "Enter a translation" : (overflow ? "Text overflows" : "Fits") + comparison,
      );
    }
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    [box, a, b].forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [text, source, width, rows]);
  return (
    <section
      aria-label="Translation layout"
      className="mt-2 space-y-3 rounded border bg-card p-3 text-sm"
    >
      {images.length > 0 && (
        <label>
          Background{" "}
          <select
            className="rounded border bg-card p-1"
            value={image?.id ?? ""}
            onChange={(event) => select(event.target.value)}
          >
            <option value="">Plain</option>
            {images.map((asset, i) => (
              <option key={asset.id} value={asset.id}>
                Screenshot {i + 1}
              </option>
            ))}
          </select>
        </label>
      )}
      {isError && (
        <button type="button" onClick={() => void refetch()}>
          Retry loading screenshots
        </button>
      )}
      <div className="relative grid min-h-32 place-items-center overflow-hidden rounded bg-muted">
        {image && (
          <img
            className="w-full cursor-crosshair"
            src={image.url}
            alt="Attached screenshot for layout"
            onClick={(event) => {
              const rect = event.currentTarget.parentElement!.getBoundingClientRect();
              setX(Math.round((100 * (event.clientX - rect.left)) / rect.width));
              setY(Math.round((100 * (event.clientY - rect.top)) / rect.height));
            }}
          />
        )}
        <textarea
          ref={field}
          aria-label={`Edit in context (${locale})`}
          dir={isRtl(locale) ? "rtl" : "ltr"}
          value={text}
          readOnly={!canEdit || expand}
          onChange={(event) => onChange(event.target.value)}
          rows={rows}
          wrap={rows === 1 ? "off" : "soft"}
          className="absolute resize-none overflow-hidden rounded border border-primary bg-card px-2 py-1 text-sm leading-5 focus:ring-1 focus:ring-primary"
          style={{
            width: width + "%",
            height: rows * 20 + 10,
            left: x + "%",
            top: y + "%",
            transform: `translate(-${x}%, -${y}%)`,
          }}
        />
        <div
          aria-hidden
          className="invisible absolute inset-0 overflow-hidden whitespace-pre text-sm"
        >
          <span lang={sourceLocale} className="inline-block" ref={original}>
            {source}
          </span>
          <span lang={locale} className="inline-block" ref={translated}>
            {text}
          </span>
        </div>
      </div>
      <p role="status" className="font-medium">
        {status}
      </p>
      <div className="grid grid-cols-2 gap-3 text-xs">
        <label>
          Width {width}%
          <input
            className="block w-full"
            type="range"
            min={15}
            max={100}
            value={width}
            onChange={(event) => setWidth(+event.target.value)}
          />
        </label>
        <label>
          Lines {rows}
          <input
            className="block w-full"
            type="range"
            min={1}
            max={4}
            value={rows}
            onChange={(event) => setRows(+event.target.value)}
          />
        </label>
        {image && (
          <>
            <label>
              Horizontal position
              <input
                className="block w-full"
                type="range"
                value={x}
                onChange={(event) => setX(+event.target.value)}
              />
            </label>
            <label>
              Vertical position
              <input
                className="block w-full"
                type="range"
                value={y}
                onChange={(event) => setY(+event.target.value)}
              />
            </label>
          </>
        )}
      </div>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={expand}
          onChange={(event) => setExpand(event.target.checked)}
        />
        Simulate expansion
      </label>
      <p className="text-xs text-muted-foreground">
        {image ? "Click the screenshot or use the sliders to position the draft. " : ""}Measurements
        use the editor font.{" "}
        {expand ? "Simulated text is read-only and never saved." : "Changes update your draft."}
      </p>
    </section>
  );
}

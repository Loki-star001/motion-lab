import { Check, ChevronDown } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface SelectOption {
  value: string;
  label: string;
}

interface SelectMenuProps {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  ariaLabel?: string;
}

/**
 * Unified theme-matched custom dropdown menu replacing native OS <select> popups.
 */
export function SelectMenu({
  value,
  options,
  onChange,
  disabled = false,
  ariaLabel,
}: SelectMenuProps) {
  const [open, setOpen] = useState(false);
  const [focusIdx, setFocusIdx] = useState(0);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; flipUp: boolean }>({
    left: 0,
    top: 0,
    width: 140,
    flipUp: false,
  });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const selectedIdx = Math.max(
    0,
    options.findIndex((o) => o.value === value)
  );
  const currentOption = options[selectedIdx] || options[0];

  const updatePosition = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const estHeight = Math.min(260, options.length * 32 + 12);
    const spaceBelow = window.innerHeight - rect.bottom - 10;
    const flipUp = spaceBelow < estHeight && rect.top > estHeight;
    const width = Math.max(rect.width, 132);
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.left));
    const top = flipUp ? Math.max(8, rect.top - 5) : rect.bottom + 5;
    setPos({ left, top, width, flipUp });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    setFocusIdx(selectedIdx);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const onScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setFocusIdx((i) => (i + 1) % options.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setFocusIdx((i) => (i - 1 + options.length) % options.length);
      } else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        const picked = options[focusIdx];
        if (picked) onChange(picked.value);
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onResize = () => setOpen(false);

    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, focusIdx, options, onChange]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`ml-select-trigger${open ? " open" : ""}`}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="ml-select-value">{currentOption?.label ?? value}</span>
        <ChevronDown size={13} strokeWidth={1.8} className="ml-select-chevron" />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            className={`ml-popover-menu ml-select-popover${pos.flipUp ? " flip-up" : ""}`}
            style={{
              left: pos.left,
              top: pos.top,
              minWidth: pos.width,
            }}
          >
            {options.map((opt, idx) => {
              const selected = opt.value === value;
              const focused = idx === focusIdx;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className={`ml-popover-item${selected ? " selected" : ""}${focused ? " focused" : ""}`}
                  onMouseEnter={() => setFocusIdx(idx)}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                >
                  <span className="ml-popover-item-label">{opt.label}</span>
                  <span className="ml-popover-check">
                    {selected && <Check size={13} strokeWidth={2.1} />}
                  </span>
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
}

import { Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type AppMenuEntry =
  | { kind: "separator" }
  | { kind: "label"; label: string }
  | {
      kind: "item";
      label: string;
      shortcut?: string;
      disabled?: boolean;
      checked?: boolean;
      title?: string;
      onSelect: () => void;
    };

export interface AppMenuGroup {
  id: string;
  label: string;
  items: AppMenuEntry[];
}

interface MenuBarProps {
  menus: AppMenuGroup[];
}

/**
 * Native-style top-left desktop software menu bar using the unified custom popover system.
 */
export function MenuBar({ menus }: MenuBarProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [anchor, setAnchor] = useState<{ left: number; top: number }>({ left: 0, top: 44 });
  const barRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const openMenu = (id: string, btnEl: HTMLButtonElement) => {
    const rect = btnEl.getBoundingClientRect();
    setAnchor({ left: Math.max(8, rect.left), top: rect.bottom + 4 });
    setOpenId(id);
  };

  useEffect(() => {
    if (!openId) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (barRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpenId(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpenId(null);
      }
    };
    const onBlur = () => setOpenId(null);

    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [openId]);

  const activeGroup = menus.find((m) => m.id === openId) || null;

  return (
    <nav ref={barRef} className="ml-menubar" aria-label="主菜单">
      {menus.map((menu) => {
        const isOpen = openId === menu.id;
        return (
          <button
            key={menu.id}
            type="button"
            className={`ml-menu-btn${isOpen ? " open" : ""}`}
            aria-haspopup="menu"
            aria-expanded={isOpen}
            onClick={(e) => {
              if (isOpen) setOpenId(null);
              else openMenu(menu.id, e.currentTarget);
            }}
            onMouseEnter={(e) => {
              if (openId && openId !== menu.id) {
                openMenu(menu.id, e.currentTarget);
              }
            }}
          >
            {menu.label}
          </button>
        );
      })}

      {activeGroup &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            className="ml-popover-menu ml-app-menu"
            style={{ left: anchor.left, top: anchor.top }}
          >
            {activeGroup.items.map((entry, idx) => {
              if (entry.kind === "separator") {
                return <div key={`sep-${idx}`} className="ml-popover-sep" role="separator" />;
              }
              if (entry.kind === "label") {
                return (
                  <div key={`lbl-${idx}`} className="ml-popover-group">
                    {entry.label}
                  </div>
                );
              }
              return (
                <button
                  key={`${entry.label}-${idx}`}
                  type="button"
                  role="menuitem"
                  disabled={entry.disabled}
                  title={entry.title}
                  className={`ml-popover-item${entry.checked ? " selected" : ""}`}
                  onClick={() => {
                    setOpenId(null);
                    entry.onSelect();
                  }}
                >
                  <span className="ml-popover-item-label">{entry.label}</span>
                  <span className="ml-popover-item-right">
                    {entry.checked && (
                      <span className="ml-popover-check">
                        <Check size={13} strokeWidth={2.1} />
                      </span>
                    )}
                    {entry.shortcut && (
                      <span className="ml-popover-shortcut">{entry.shortcut}</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </nav>
  );
}

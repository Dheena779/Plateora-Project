import { useEffect, useId, useRef } from "react";
import { Ellipsis } from "lucide-react";
import "./row-action-menu.css";

export default function RowActionMenu({ label, actions }) {
  const id = useId();
  const trigger = useRef(null);
  const panel = useRef(null);

  function position() {
    const rect = trigger.current.getBoundingClientRect();
    const width = Math.min(236, window.innerWidth - 24);
    const below = window.innerHeight - rect.bottom - 18;
    const above = rect.top - 18;
    const openBelow = below >= actions.length * 42 + 12 || below >= above;
    Object.assign(panel.current.style, {
      width: width + "px",
      left:
        Math.max(
          12,
          Math.min(rect.right - width, window.innerWidth - width - 12),
        ) + "px",
      top: openBelow ? rect.bottom + 6 + "px" : "auto",
      bottom: openBelow ? "auto" : window.innerHeight - rect.top + 6 + "px",
      maxHeight: Math.max(0, openBelow ? below : above) + "px",
    });
  }

  useEffect(() => {
    function follow(event) {
      if (
        panel.current?.matches(":popover-open") &&
        (!(event.target instanceof Node) ||
          !panel.current.contains(event.target))
      )
        position();
    }
    window.addEventListener("resize", follow);
    window.addEventListener("scroll", follow, true);
    return () => {
      window.removeEventListener("resize", follow);
      window.removeEventListener("scroll", follow, true);
    };
  }, []);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="button secondary row-action-trigger"
        aria-label={label}
        title={label}
        popoverTarget={id}
        onClick={position}
      >
        <Ellipsis size={20} aria-hidden="true" />
      </button>
      <div
        id={id}
        ref={panel}
        popover="auto"
        className="row-action-menu"
        role="group"
        aria-label={label}
      >
        {actions.map(
          ({
            label: actionLabel,
            icon: Icon,
            onClick,
            disabled,
            destructive,
          }) => (
            <button
              key={actionLabel}
              type="button"
              disabled={disabled}
              className={destructive ? "row-action-destructive" : undefined}
              onClick={() => {
                panel.current.hidePopover();
                trigger.current.focus();
                onClick();
              }}
            >
              <Icon size={16} aria-hidden="true" />
              {actionLabel}
            </button>
          ),
        )}
      </div>
    </>
  );
}

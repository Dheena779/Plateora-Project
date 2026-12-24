import React, { Children, cloneElement, Fragment, isValidElement, useId, useLayoutEffect, useRef, useState } from "react";
import { Ellipsis } from "lucide-react";
import "./adaptive-actions.css";

function collectActions(children, path = "") {
  return Children.toArray(children).flatMap((child, index) => {
    if (!isValidElement(child)) return [];
    const key = path + (child.key ?? index);
    return child.type === Fragment ? collectActions(child.props.children, key + "/") : [{ key, child }];
  });
}

function priority({child}) {
  if (child.props["aria-current"] || child.props["aria-pressed"] === true || child.props["aria-selected"] === true) return 2;
  return child.props.className?.split(/\s+/).some(name => name === "primary" || name === "admin-primary") ? 1 : 0;
}

export default function AdaptiveActions({
  as: Element = "div", className = "", children, moreLabel = "More actions", ...attributes
}) {
  const actions = collectActions(children);
  const [layout, setLayout] = useState({ hidden: [], width: null });
  const root = useRef(null);
  const trigger = useRef(null);
  const popover = useRef(null);
  const widths = useRef(new Map());
  const id = useId();
  const hidden = new Set(layout.hidden.filter(key => widths.current.has(key)));
  const inline = actions.filter(action => !hidden.has(action.key));
  const overflow = actions.filter(action => hidden.has(action.key));

  function position() {
    if (!trigger.current || !popover.current) return;
    const rect = trigger.current.getBoundingClientRect();
    const width = Math.min(300, window.innerWidth - 24);
    const below = window.innerHeight - rect.bottom - 18;
    const above = rect.top - 18;
    const opensBelow = below >= Math.min(260, overflow.length * 48 + 12) || below >= above;
    Object.assign(popover.current.style, {
      width: width + "px",
      left: Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12)) + "px",
      top: opensBelow ? rect.bottom + 6 + "px" : "auto",
      bottom: opensBelow ? "auto" : window.innerHeight - rect.top + 6 + "px",
      maxHeight: Math.max(0, opensBelow ? below : above) + "px",
    });
  }

  useLayoutEffect(() => {
    const strip = root.current;
    if (!strip) return;
    const slots = [...strip.querySelectorAll(":scope > [data-action-key]")];

    function measure() {
      if (!strip.clientWidth) return;
      const style = getComputedStyle(strip);
      const gap = parseFloat(style.columnGap) || 0;
      const padding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const border = (parseFloat(style.borderLeftWidth) || 0) + (parseFloat(style.borderRightWidth) || 0);
      const available = strip.clientWidth - padding;
      for (const slot of slots) widths.current.set(slot.dataset.actionKey, slot.getBoundingClientRect().width);
      const widthOf = action => widths.current.get(action.key) || 0;
      const ideal = actions.reduce((sum, action) => sum + widthOf(action), 0) + Math.max(0, actions.length - 1) * gap;
      const hidden = [];
      if (ideal > available + 1) {
        let used = trigger.current?.getBoundingClientRect().width || 42;
        const ordered = [...actions].sort((first, second) => priority(second) - priority(first));
        for (const action of ordered) {
          const needed = widthOf(action) + gap;
          if (used + needed <= available + 1) used += needed;
          else hidden.push(action.key);
        }
      }
      const width = Math.ceil(Math.max(42, ideal) + padding + Math.max(0, border));
      setLayout(previous => previous.width === width && previous.hidden.length === hidden.length &&
        previous.hidden.every((key, index) => key === hidden[index]) ? previous : { width, hidden });
      if (popover.current?.matches(":popover-open")) position();
    }

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    slots.forEach(slot => observer.observe(slot));
    function follow(event) {
      if (popover.current?.matches(":popover-open") && (!(event.target instanceof Node) || !popover.current.contains(event.target))) position();
    }
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
    };
  });

  if (!actions.length) return null;

  return <Element {...attributes} ref={root} className={"adaptive-actions " + className}
    style={layout.width == null ? undefined : { "--adaptive-width": layout.width + "px" }}>
    {inline.map(({key,child}) => cloneElement(child, {key, "data-action-key": key}))}
    {overflow.length > 0 && <>
      <button ref={trigger} type="button" className="button secondary adaptive-action-trigger"
        title={moreLabel} aria-label={moreLabel} popoverTarget={id} onClick={position}>
        <Ellipsis size={20} aria-hidden="true"/>
      </button>
      <div ref={popover} popover="auto" id={id} className="adaptive-action-menu" role="group" aria-label={moreLabel}
        onClick={event => {
          if (event.target.closest("button") && !event.defaultPrevented) {
            popover.current?.hidePopover();
            trigger.current?.focus({preventScroll:true});
          }
        }}>
        {overflow.map(({key,child}) => <div key={key}>{child}</div>)}
      </div>
    </>}
  </Element>;
}

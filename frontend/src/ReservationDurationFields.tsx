import {useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent} from "react";

export type ReservationDuration = {hours: string; minutes: string};

export function reservationDurationForMinutes(minutes: number | null): ReservationDuration {
  if (minutes === null || !Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
    return {hours: "", minutes: ""};
  }
  return {hours: String(Math.floor(minutes / 60)), minutes: String(minutes % 60)};
}

export function reservationDurationMinutes({hours, minutes}: ReservationDuration): number | null {
  if (!/^\d{0,2}$/.test(hours) || !/^\d{0,2}$/.test(minutes) || Number(minutes) >= 60) {
    return null;
  }
  const total = Number(hours) * 60 + Number(minutes);
  return total >= 1 && total <= 1440 ? total : null;
}

type DurationUnitProps = {
  label: string;
  unit: string;
  value: string;
  max: number;
  disabled: boolean;
  form?: string;
  change: (value: string) => void;
};

function DurationUnit({label, unit, value, max, disabled, form, change}: DurationUnitProps) {
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const open = active !== null && !disabled;
  const selected = value === "" ? null : Number(value);
  const initial = Math.min(max, selected ?? 0);

  useEffect(() => {
    if (disabled) setActive(null);
    if (!open) return;
    const dismissOutside = (event: Event) => {
      if (root.current && !event.composedPath().includes(root.current)) setActive(null);
    };
    document.addEventListener("pointerdown", dismissOutside, true);
    document.addEventListener("focusin", dismissOutside, true);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside, true);
      document.removeEventListener("focusin", dismissOutside, true);
    };
  }, [open, disabled]);

  useLayoutEffect(() => {
    const anchor = root.current;
    const menu = list.current;
    if (!open || !anchor || !menu) return;
    const body = anchor.closest(".reservation-dialog-body, .reservation-rule-scroll");
    const viewport = window.visualViewport;
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const bounds = body?.getBoundingClientRect();
      const top = viewport?.offsetTop ?? 0;
      const bottom = top + (viewport?.height ?? window.innerHeight);
      const above = rect.top - Math.max(top, bounds?.top ?? top);
      const below = Math.min(bottom, bounds?.bottom ?? bottom) - rect.bottom;
      const upwards = below < 188 && above > below;
      menu.dataset.above = String(upwards);
      menu.style.maxHeight = Math.max(0, Math.min(180, (upwards ? above : below) - 8)) + "px";
    };
    place();
    body?.addEventListener("scroll", place, {passive: true});
    window.addEventListener("resize", place);
    viewport?.addEventListener("resize", place);
    viewport?.addEventListener("scroll", place);
    return () => {
      body?.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
      viewport?.removeEventListener("resize", place);
      viewport?.removeEventListener("scroll", place);
    };
  }, [open]);

  useLayoutEffect(() => {
    const menu = list.current;
    const option = active === null ? null : menu?.children[active] as HTMLElement | undefined;
    if (!menu || !option) return;
    // Keep the active option in view without scrolling the reservation dialog.
    if (option.offsetTop < menu.scrollTop || option.offsetTop + option.offsetHeight > menu.scrollTop + menu.clientHeight) {
      menu.scrollTop = option.offsetTop - (menu.clientHeight - option.offsetHeight) / 2;
    }
  }, [active]);

  function choose(number: number) {
    if (input.current?.matches(":disabled")) return;
    change(String(number));
    setActive(null);
    input.current?.focus({preventScroll: true});
  }

  function navigate(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Tab") {
      setActive(null);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive(active === null ? initial : Math.max(0, Math.min(max, active + step)));
      return;
    }
    if (!open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setActive(null);
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(active!);
    }
  }

  return <div className="reservation-duration-unit" ref={root}>
    <label>
      <input ref={input} aria-label={label + " · " + unit} type="text" inputMode="numeric"
        role="combobox" aria-autocomplete="none" aria-expanded={open}
        aria-controls={open ? listId : undefined} aria-activedescendant={open ? listId + "-" + active : undefined}
        autoComplete="off" placeholder="0" value={value} disabled={disabled} form={form}
        onClick={() => setActive(open ? null : initial)} onKeyDown={navigate}
        onChange={event => {
          const text = event.currentTarget.value;
          if (/^[0-9]{0,2}$/.test(text)) { change(text); setActive(null); }
        }}/>
      <span>{unit}</span>
    </label>
    {open && <ul ref={list} id={listId} className="reservation-duration-options" role="listbox"
      aria-label={label + " · " + unit + " 선택"} tabIndex={-1}>
      {Array.from({length: max + 1}, (_, number) =>
        <li key={number} role="option" id={listId + "-" + number} aria-selected={number === selected}
          data-active={number === active} onMouseDown={event => event.preventDefault()} onClick={() => choose(number)}>
          {number}{unit}
        </li>)}
    </ul>}
  </div>;
}

export default function ReservationDurationFields({
  label, hours, minutes, onChange, disabled = false, form,
}: ReservationDuration & {
  label: string;
  onChange: (duration: ReservationDuration) => void;
  disabled?: boolean;
  form?: string;
}) {
  return <div className="reservation-duration reservation-duration-fields" role="group" aria-label={label}>
    <DurationUnit label={label} unit="시간" max={24} value={hours} disabled={disabled} form={form}
      change={value => onChange({hours: value, minutes})}/>
    <DurationUnit label={label} unit="분" max={59} value={minutes} disabled={disabled} form={form}
      change={value => onChange({hours, minutes: value})}/>
  </div>;
}

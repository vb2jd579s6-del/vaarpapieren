import { useEffect, useId, useMemo, useState, type KeyboardEvent } from "react";
import { t } from "../i18n";
import { findPort, fold, portsWithCode, searchPorts, type Port } from "../lib/domain/ports";
import type { PortRef } from "../lib/domain/voyages";
import { countryName, loadPorts } from "../lib/ports";
import { PortChoice } from "./PortChoice";

interface PortFieldProps {
  label: string;
  value: PortRef;
  error?: string;
  onChange: (port: PortRef) => void;
}

const SHOWN = 8;

/** Type to search the built-in port list; any other text is kept as a port without a position. */
export function PortField({ label, value, error, onChange }: PortFieldProps) {
  const id = useId();
  const [ports, setPorts] = useState<Port[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  /** Ports that share the code that was typed: a window asks which one is meant. */
  const [sharing, setSharing] = useState<Port[]>([]);
  useEffect(() => {
    loadPorts().then(setPorts, (err) => console.error("Could not read the port list", err));
  }, []);

  const found = useMemo(() => (open ? searchPorts(ports, value.name, countryName, SHOWN) : []), [open, ports, value.name]);
  const chosen = findPort(ports, value.id, value.name);
  const choose = (port: Port) => {
    onChange({ id: port.id, name: port.name });
    setOpen(false);
    setSharing([]);
  };
  /** A code of one port chooses it, a code of several asks. False when it is no code. */
  const chooseByCode = () => {
    const withCode = portsWithCode(ports, value.name);
    if (withCode.length === 1) choose(withCode[0]);
    else if (withCode.length > 1) {
      setOpen(false);
      setSharing(withCode);
    }
    return withCode.length > 0;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!open || found.length === 0) return;
    if (e.key === "ArrowDown") setActive((active + 1) % found.length);
    else if (e.key === "ArrowUp") setActive((active + found.length - 1) % found.length);
    else if (e.key === "Enter") {
      if (active > 0 || !chooseByCode()) choose(found[active]);
    }
    else if (e.key === "Escape") setOpen(false);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  /** A code or a name typed in full counts as chosen, unless several ports have it. */
  const leave = () => {
    setOpen(false);
    if (value.id !== null || chooseByCode()) return;
    const exact = ports.filter((p) => fold(p.name) === fold(value.name));
    if (exact.length === 1) choose(exact[0]);
  };

  return (
    <div className={`field port-field${error ? " has-error" : ""}`}>
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className="input"
        role="combobox"
        aria-expanded={found.length > 0}
        aria-controls={`${id}-list`}
        aria-activedescendant={found.length > 0 ? `${id}-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder={t.voyages.portPlaceholder}
        value={value.name}
        onChange={(e) => {
          onChange({ id: null, name: e.target.value });
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
        onBlur={leave}
      />
      {found.length > 0 && (
        <ul id={`${id}-list`} className="port-options" role="listbox" aria-label={label}>
          {found.map((p, i) => (
            // On mouse down, before the field loses focus and closes the list.
            <li key={`${p.id} ${p.name}`} id={`${id}-${i}`} role="option" aria-selected={i === active} onMouseDown={(e) => (e.preventDefault(), choose(p))} onMouseEnter={() => setActive(i)}>
              <strong>{p.name}</strong>
              <span className="muted">{[countryName(p.country), p.locode].filter(Boolean).join(" · ")}</span>
            </li>
          ))}
        </ul>
      )}
      {error ? (
        <span className="field-error">{error}</span>
      ) : chosen ? (
        <span className="field-hint">{[countryName(chosen.country), chosen.locode].filter(Boolean).join(" · ")}</span>
      ) : (
        !open && ports.length > 0 && value.name.trim() !== "" && <span className="field-hint">{portsWithCode(ports, value.name).length > 0 ? t.voyages.chooseCode : t.voyages.portUnknown}</span>
      )}
      {sharing.length > 0 && <PortChoice code={value.name} ports={sharing} onChoose={choose} onClose={() => setSharing([])} />}
    </div>
  );
}

import { t } from "../i18n";
import type { Port } from "../lib/domain/ports";
import { countryName } from "../lib/ports";
import { Modal } from "./Modal";

interface PortChoiceProps {
  /** The code as typed. */
  code: string;
  /** The ports that have it, from portsWithCode. */
  ports: Port[];
  onChoose: (port: Port) => void;
  onClose: () => void;
}

/** Tells two ports with the same name and country apart, such as Gloucester. */
const position = ({ lat, lon }: Port) => `${Math.abs(lat).toFixed(1)}° ${lat < 0 ? "S" : "N"}, ${Math.abs(lon).toFixed(1)}° ${lon < 0 ? "W" : "E"}`;

/** Several ports share a code: the user picks the one that is meant. */
export function PortChoice({ code, ports, onChoose, onClose }: PortChoiceProps) {
  return (
    <Modal
      title={t.ports.chooseTitle}
      onClose={onClose}
      footer={
        <button className="btn" onClick={onClose}>
          {t.actions.cancel}
        </button>
      }
    >
      <p>{t.ports.chooseText(code.trim().toUpperCase())}</p>
      {ports.map((port) => (
        <button key={`${port.id} ${port.name} ${port.lat}`} className="btn" onClick={() => onChoose(port)}>
          <strong>{port.name}</strong> <span className="muted">{[countryName(port.country), ...port.otherNames, position(port)].join(" · ")}</span>
        </button>
      ))}
    </Modal>
  );
}

import { useState } from "react";
import { Requirements } from "../components/Requirements";
import { SeaTime } from "../components/SeaTime";
import { SegmentedControl } from "../components/SegmentedControl";
import { Vessels } from "../components/Vessels";
import { t } from "../i18n";

type Section = "seaTime" | "vessels" | "requirements";

/** Sea time, the vessels and the certificates a role needs. */
export function Career({ onAddDocument }: { onAddDocument: (name: string) => void }) {
  const [section, setSection] = useState<Section>("seaTime");
  return (
    <div className="career">
      <div className="career-head">
        <h2>{t.tabs.career}</h2>
        <SegmentedControl
          label={t.tabs.career}
          value={section}
          onChange={setSection}
          segments={[
            { id: "seaTime", label: t.career.seaTime },
            { id: "vessels", label: t.vessels.title },
            { id: "requirements", label: t.career.requirements },
          ]}
        />
      </div>
      {section === "seaTime" && <SeaTime />}
      {section === "vessels" && <Vessels />}
      {section === "requirements" && <Requirements onAdd={onAddDocument} />}
    </div>
  );
}

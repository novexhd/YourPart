import { useCallback, useState } from "react";

type Props = {
  onFile: (file: File) => void;
  onPick: () => void;
};

export default function DropZone({ onFile, onPick }: Props) {
  const [over, setOver] = useState(false);
  const [hover, setHover] = useState(false);

  const handleDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setOver(false);
      setHover(false);
      const file = event.dataTransfer.files?.[0];
      if (file) onFile(file);
    },
    [onFile],
  );

  return (
    <div
      className={`dropzone ${over ? "over" : ""} ${hover ? "hover" : ""}`}
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={handleDrop}
      onClick={onPick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      role="button"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") onPick();
      }}
    >
      <div className="staff-art" aria-hidden>
        <svg viewBox="0 0 320 120" width="100%" height="100%">
          {[30, 42, 54, 66, 78].map((y) => (
            <line key={y} x1="8" y1={y} x2="312" y2={y} stroke="currentColor" strokeWidth="1" opacity="0.45" />
          ))}
          <g fill="currentColor">
            <ellipse cx="52" cy="66" rx="7" ry="5" transform="rotate(-18 52 66)" />
            <rect x="58" y="34" width="2.4" height="32" />
            <ellipse cx="102" cy="54" rx="7" ry="5" transform="rotate(-18 102 54)" />
            <rect x="108" y="22" width="2.4" height="32" />
            <ellipse cx="150" cy="42" rx="7" ry="5" transform="rotate(-18 150 42)" />
            <rect x="156" y="10" width="2.4" height="32" />
            <ellipse cx="206" cy="54" rx="7" ry="5" transform="rotate(-18 206 54)" />
            <rect x="212" y="22" width="2.4" height="32" />
            <ellipse cx="258" cy="66" rx="7" ry="5" transform="rotate(-18 258 66)" />
            <rect x="264" y="34" width="2.4" height="32" />
          </g>
        </svg>
      </div>
      <h1>Noten-PDF hierher ziehen</h1>
      <p>
        oder <span className="underline">PDF auswählen</span> · Tempo, Vorzeichen und Noten werden erkannt und als
        MP3 gerendert
      </p>
    </div>
  );
}

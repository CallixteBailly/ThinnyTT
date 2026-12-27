import React, { useMemo } from "react";
import qrcode from "qrcode-generator";

/**
 * A QR code drawn as an SVG of squares: one rect per black cell, on a white ground with its quiet
 * zone. Loaded only when a code is shown (see PhoneGroup), so the page pays for it when it needs it.
 */
export const QrCode: React.FC<{ value: string; size?: number; label?: string }> = ({
  value,
  size = 168,
  label = "QR code",
}) => {
  const cells = useMemo((): boolean[][] => {
    const code = qrcode(0, "M");
    code.addData(value, "Byte");
    code.make();
    const count = code.getModuleCount();
    const rows: boolean[][] = [];
    for (let row = 0; row < count; row += 1) {
      const line: boolean[] = [];
      for (let column = 0; column < count; column += 1) line.push(code.isDark(row, column));
      rows.push(line);
    }
    return rows;
  }, [value]);
  const count = cells.length;
  // Four cells of quiet zone on every side, as the standard asks of a reader.
  const unit = size / (count + 8);
  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      style={{ display: "block", background: "#ffffff", borderRadius: 4 }}
    >
      {cells.flatMap((line, row) =>
        line.map((dark, column) =>
          dark ? (
            <rect
              key={`${row}-${column}`}
              x={(column + 4) * unit}
              y={(row + 4) * unit}
              width={unit}
              height={unit}
              fill="#000000"
            />
          ) : null,
        ),
      )}
    </svg>
  );
};

export default QrCode;

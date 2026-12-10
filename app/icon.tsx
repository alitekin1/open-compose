import { ImageResponse } from "next/og";

export const size = { width: 64, height: 64 };
export const contentType = "image/png";

export default function Icon() {
  const ink = "#e5f1dd";
  return new ImageResponse(
    <div style={{ display: "flex", width: "100%", height: "100%", background: "#212620", borderRadius: 16, position: "relative" }}>
      {[18, 35].flatMap(top => [18, 35].map(left => (
        <div key={top + ":" + left} style={{ position: "absolute", top, left, width: 11, height: 11, border: `3px solid ${ink}`, borderRadius: 6 }} />
      )))}
      {[26, 35].map(offset => (
        <div key={"vertical" + offset} style={{ position: "absolute", top: 24, left: offset, width: 3, height: 16, background: ink }} />
      ))}
      {[26, 35].map(offset => (
        <div key={"horizontal" + offset} style={{ position: "absolute", top: offset, left: 24, width: 16, height: 3, background: ink }} />
      ))}
    </div>,
    size,
  );
}

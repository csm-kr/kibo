"use client";

import { useEffect, useRef, type MouseEvent } from "react";
import { localName } from "@/lib/adapters/catalog";
import { ORIGIN_ID, RAIL_MAP_SIZE, railHubs, railLines, railStations, stationById, transferStations, type RailRoute } from "@/lib/kiosk/railNetwork";
import type { KioskLocale } from "@/types/menu";

const { width: WIDTH, height: HEIGHT } = RAIL_MAP_SIZE;
const PAPER = "#FBFAF6";
const labelPositions: Record<string, { dx: number; dy: number; align: CanvasTextAlign }> = {
  [ORIGIN_ID]: { dx: 13, dy: 30, align: "left" },
  north: { dx: -3, dy: -19, align: "center" },
  east: { dx: -1, dy: -13, align: "center" },
  airport: { dx: 4, dy: -12, align: "right" },
  west: { dx: -9, dy: -8, align: "right" },
  river: { dx: -11, dy: -10, align: "right" },
  yuzukawa: { dx: -11, dy: -11, align: "right" },
  shiraho: { dx: -10, dy: -9, align: "right" },
  bay: { dx: 8, dy: 26, align: "center" },
  port: { dx: 12, dy: 26, align: "left" },
  south: { dx: 12, dy: -10, align: "left" },
  hill: { dx: 2, dy: -12, align: "center" },
};

type Point = { x: number; y: number };

function stroke(ctx: CanvasRenderingContext2D, stops: Point[], width: number, color: string) {
  ctx.beginPath();
  stops.forEach(({ x, y }, i) => i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y));
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function dot(ctx: CanvasRenderingContext2D, { x, y }: Point, radius: number, color: string, border: number) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = "white";
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = border;
  ctx.stroke();
}

export function RailMap({ locale, route, onStation }: {
  locale: KioskLocale;
  route?: RailRoute;
  onStation(id: string): void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const surface = canvas.current;
    const ctx = surface?.getContext("2d");
    if (!surface || !ctx) return;
    const scale = Math.min(window.devicePixelRatio, 2);
    surface.width = WIDTH * scale;
    surface.height = HEIGHT * scale;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.globalAlpha = route ? 0.28 : 1;
    for (const line of railLines) {
      const track = line.tracks.flat();
      stroke(ctx, track, 8.5, PAPER);
      if (line.express) ctx.setLineDash([10, 6]);
      stroke(ctx, track, 5.5, line.color);
      ctx.setLineDash([]);
      for (const stop of line.stops) dot(ctx, stop, 2.8, line.color, 1.3);
    }
    ctx.globalAlpha = 1;

    if (route) {
      for (const leg of route.legs) {
        const line = railLines[leg.lineIndex];
        const from = Math.min(leg.from, leg.to);
        const to = Math.max(leg.from, leg.to);
        const track = line.tracks.slice(from, to).flat();
        stroke(ctx, track, 16, PAPER);
        stroke(ctx, track, 10, line.color);
        for (const stop of line.stops.slice(from, to + 1)) dot(ctx, stop, 4, line.color, 1.8);
      }
    }

    const highlighted = new Set(route && [route.destinationId, ...transferStations(route).map((station) => station.id)]);
    const destination = route && stationById(route.destinationId);
    const labels = destination && !railHubs.some((hub) => hub.id === destination.id) ? [...railHubs, destination] : railHubs;
    for (const hub of labels) {
      const marked = hub.id === ORIGIN_ID || highlighted.has(hub.id);
      ctx.globalAlpha = route && !marked ? 0.62 : 1;
      dot(ctx, hub, marked ? 9 : 6.4, marked ? "#56163f" : "#423747", marked ? 3.7 : 2.4);
    }
    for (const hub of labels) {
      const marked = hub.id === ORIGIN_ID || highlighted.has(hub.id);
      const { dx, dy, align } = labelPositions[hub.id] ?? { dx: 0, dy: -14, align: "center" };
      ctx.globalAlpha = route && !marked ? 0.62 : 1;
      ctx.font = marked ? "bold 25px system-ui" : "600 18px system-ui";
      ctx.textAlign = align;
      ctx.textBaseline = "bottom";
      ctx.strokeStyle = PAPER;
      ctx.lineWidth = 5;
      ctx.fillStyle = "#261a29";
      const name = localName(hub.name, locale);
      const width = ctx.measureText(name).width;
      const before = align === "center" ? width / 2 : align === "right" ? width : 0;
      const after = width - before;
      const x = Math.min(WIDTH - after - 8, Math.max(before + 8, hub.x + dx));
      const y = hub.y + dy;
      ctx.strokeText(name, x, y);
      ctx.fillText(name, x, y);
    }
  }, [locale, route]);

  function select(event: MouseEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - rect.left) * WIDTH / rect.width;
    const y = (event.clientY - rect.top) * HEIGHT / rect.height;
    let nearest: string | undefined;
    let distance = 21;
    for (const station of railStations) {
      const d = Math.hypot(station.x - x, station.y - y);
      if (station.id !== ORIGIN_ID && d < distance) {
        nearest = station.id;
        distance = d;
      }
    }
    if (nearest) onStation(nearest);
  }

  const label = {
    ja: "全路線の地図。駅は下の駅名検索でも選べます。",
    ko: "전체 노선도. 역 이름 검색으로도 목적지를 고를 수 있어요.",
    en: "Full network map. You can also choose a station in the search below.",
  };
  return (
    <canvas ref={canvas} width={WIDTH} height={HEIGHT} onClick={select} role="img"
      aria-label={localName(label, locale)} data-station-count={railStations.length}
      data-highlight-route={route?.id}
      className="aspect-[100/43] w-full cursor-crosshair rounded-[16px] bg-[#FBFAF6]" />
  );
}

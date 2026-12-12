import { useEffect, useRef, useState } from "react";

import { type Tilt, Steering } from "./steering";
export function useTilt() {
  const [active, setActive] = useState(false),
    [status, setStatus] = useState<Tilt>("off"),
    [lane, setLane] = useState(1);
  const controller = useRef(new Steering());
  useEffect(() => {
    if (!active) return;
    const s = (controller.current = new Steering());
    const start = performance.now();
    function read(e: DeviceMotionEvent) {
      const v = e.accelerationIncludingGravity;
      if (typeof v?.x !== "number" || typeof v.y !== "number") return;
      s.record(v.x, v.y, performance.now());
      setLane(s.lane);
    }
    window.addEventListener("devicemotion", read);
    const t = setInterval(() => {
      const now = performance.now();
      const state = s.state(now);
      if (now - start > 4500 && s.last === -Infinity) {
        setStatus("denied");
        setActive(false);
      } else setStatus(state);
    }, 100);
    return () => {
      clearInterval(t);
      window.removeEventListener("devicemotion", read);
    };
  }, [active]);
  async function enable() {
    try {
      if (!isSecureContext || typeof DeviceMotionEvent === "undefined") throw Error();
      const api = DeviceMotionEvent as typeof DeviceMotionEvent & { requestPermission?: () => Promise<string> };
      if (api.requestPermission && (await api.requestPermission()) !== "granted") throw Error();
      setLane(1);
      setActive(true);
      setStatus("waiting");
    } catch {
      setStatus("denied");
      setActive(false);
    }
  }
  return {
    active,
    status,
    lane,
    enable,
    stop: () => {
      setStatus("off");
      setActive(false);
    },
    controller,
  };
}

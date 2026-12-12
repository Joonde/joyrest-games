// Rebuild the transparent sprite sheets from the two rigged GLBs. node render.cjs <models> [sample|dance|head|moods]
const { chromium } = require("playwright"),
  fs = require("node:fs"),
  path = require("node:path");
const keys = ["fd99a8", "38c17d", "b97c51", "58f092", "7f5121", "43b5ef", "235cc1", "852b8a", "c12e56", "ad6db1"];
async function make() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || undefined,
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--disable-dev-shm-usage"],
  });
  try {
    for (const hero of ["Joy", "Iskra"]) {
      const page = await browser.newPage();
      const moods = process.argv[3] === "moods";
      const dance = process.argv[3] === "dance" || process.argv[3] === "head";
      await page.addScriptTag({
        content: "window.makeDance=" + (moods ? require("./reactions.cjs") : require("./dance.cjs")).toString(),
      });
      for (const mod of ["three/build/three.min.js", "three/examples/js/loaders/GLTFLoader.js"])
        await page.addScriptTag({ path: require.resolve(mod) });
      await page.evaluate(
        async ([data, isMoods]) => {
          const T = THREE;
          const gltf = await new Promise((ok, no) =>
            new T.GLTFLoader().parse(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)).buffer, "", ok, no),
          );
          const ren = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
          ren.outputEncoding = T.sRGBEncoding;
          const cam = new T.OrthographicCamera(-0.52, 0.52, 1.14, -0.02, 0.1, 10);
          cam.position.set(0, 0, 3);
          const s = new T.Scene();
          s.add(gltf.scene);
          s.add(new T.HemisphereLight(0xfffaff, 0xdac6ff, 0.57));
          for (let [x, y, z, co, int] of [
            [-2, 3, 4, 0xffeddf, 0.61],
            [3, 1, -2, 0x68ffff, 1.26],
            [2, 1, 1, 0xc0adff, 0.18],
            [-2, 1, -2, 0xff78b8, 0.92],
          ]) {
            let a = new T.DirectionalLight(co, int);
            a.position.set(x, y, z);
            s.add(a);
          }
          const b = {},
            home = {},
            v = (...p) => new T.Vector3(...p),
            q = () => new T.Quaternion(),
            world = (n) => b[n].getWorldPosition(v());
          gltf.scene.traverse((o) => {
            if (o.isMesh) {
              o.frustumCulled = false;
              o.material.normalScale.set(0.65, 0.65);
            }
            if (o.isBone) {
              let n = o.name.slice(9);
              b[n] = o;
              home[n] = world(n);
            }
          });
          const turn = (n, rot) => {
            let o = b[n];
            if (!o) return;
            o.quaternion.copy(o.parent.getWorldQuaternion(q()).invert().multiply(rot)).normalize();
            o.updateMatrixWorld(true);
          };
          const tilt = (n, x, y, z) => turn(n, q().setFromEuler(new T.Euler(x, y, z)));
          const dir = (n, j, d) =>
            turn(n, q().setFromUnitVectors(home[j].clone().sub(home[n]).normalize(), d.clone().normalize()));
          const ik = (a, k, h, point, pole) => {
            const origin = world(a),
              axis = point.clone().sub(origin),
              l1 = home[k].distanceTo(home[a]),
              l2 = home[k].distanceTo(home[h]);
            const len = Math.max(Math.abs(l1 - l2) + 0.002, Math.min(l1 + l2 - 0.0001, axis.length()));
            axis.normalize();
            const part = (len * len + l1 * l1 - l2 * l2) / (2 * len);
            pole.addScaledVector(axis, -pole.dot(axis)).normalize();
            const upper = axis
              .clone()
              .multiplyScalar(part)
              .addScaledVector(pole, Math.sqrt(Math.max(0, l1 * l1 - part * part)));
            dir(a, k, upper);
            const lower = axis.multiplyScalar(len).sub(upper);
            dir(k, h, lower);
            return lower;
          };
          const walls = [
            "TT",
            "VV",
            "GG",
            "DD",
            "UI",
            "IU",
            "UU",
            "LL",
            "UT",
            "TU",
            "TD",
            "DT",
            "VD",
            "DV",
            "VV",
            "TG",
            "GT",
            "GL",
            "LG",
            "VV",
          ];
          const angles = { T: [0, 0], V: [43, 43], G: [0, 88], D: [-46, -46], U: [72, 76], I: [-81, -82], L: [0, -82] };
          const joy = !!b.Ponytail;
          // Body-space wrist targets. Positions are in thousandths of character height.
          function pose(id, t, wall) {
            const tau = 2 * Math.PI,
              g = t * tau,
              sw = Math.sin(g),
              beats = Math.sin(4 * g),
              nod = Math.cos(3 * g);
            const ease = (x) => {
              x = Math.max(0, Math.min(1, x));
              return x * x * (3 - 2 * x);
            };
            const window = (a, b, c, d) => ease((t - a) / (b - a)) * ease((d - t) / (d - c));
            const run = window(0, 0.1, 0.91, 1),
              reach = window(0.23, 0.39, 0.69, 0.84),
              surprise = window(0.12, 0.22, 0.71, 0.96);
            const path = (...rows) => {
              const j = rows.findIndex((r) => r[0] >= t);
              if (j <= 0) return rows[j === 0 ? 0 : rows.length - 1].slice(1);
              let p = rows[j - 1],
                r = rows[j],
                u = ease((t - p[0]) / (r[0] - p[0]));
              return p.slice(1).map((x, i) => x + (r[i + 1] - x) * u);
            };
            let bend = 0.04,
              lean = 0,
              yaw = 0,
              dip = 0,
              look = 0;
            if (!wall) {
              yaw = 0.18 * sw;
              lean = 0.045 * sw;
              dip = 0.013 + 0.009 * nod;
              look = 0.05 * beats;
              switch (id) {
                case 0:
                  bend = 0.23 + 0.18 * beats * run;
                  look = 0.29;
                  dip += 0.011 * beats;
                  break;
                case 1:
                  yaw = 0.32 * sw;
                  lean = 0.095 * beats;
                  break;
                case 2:
                  bend = 0.08 + 0.15 * reach;
                  look = 0.46 * window(0.62, 0.74, 0.85, 0.96);
                  yaw = 0.28 * sw;
                  break;
                case 3:
                  lean = -0.15 * Math.sin(3 * g) * reach;
                  look = 0.1 * sw;
                  break;
                case 4:
                  lean = 0.11 * sw;
                  yaw = -0.2 + sw * 0.09;
                  look = 0.14 + 0.095 * beats;
                  break;
                case 5:
                  look = 0.15 * sw;
                  break;
                case 6:
                  look = -0.36 * window(0.06, 0.18, 0.64, 0.81);
                  lean = 0.14 * reach;
                  break;
                case 7:
                  bend = 0.28 + 0.16 * nod;
                  look = 0.12 * nod;
                  dip = 0.03 + 0.015 * nod;
                  break;
                case 8:
                  dip = 0.019 + 0.016 * Math.cos(5 * g);
                  look = -0.11;
                  break;
                case 9:
                  bend = -0.28 * surprise;
                  look = -0.13 * surprise;
                  dip += 0.036 * surprise;
                  break;
              }
            } else {
              dip = id === 19 ? 0.115 : id === 14 ? 0.054 : 0.012;
              bend = id === 19 ? 0.18 : 0.015;
            }
            b.Hips.position.copy(home.Hips).add(v(wall ? 0 : 0.023 * sw, -dip, 0));
            tilt("Hips", 0, yaw * 0.28, 0);
            for (let [i, m] of ["Spine", "Spine1", "Spine2"].entries()) tilt(m, (bend * (i + 1)) / 3, yaw, lean);
            tilt("Neck", look * 0.64, yaw * 0.5, lean * 0.66);
            tilt("Head", look, yaw * 0.6, lean * 0.75);
            tilt("Ponytail", look + 0.08 * sw, yaw * 0.52, lean * 0.35);
            for (const sign of [-1, 1]) {
              const side = sign > 0 ? "Left" : "Right",
                a = side + "Arm",
                k = side + "ForeArm",
                h = side + "Hand",
                foot = side + "Foot";
              const fp = home[foot].clone().add(v(sign * (wall && (id === 14 || id === 19) ? 0.087 : 0.008), 0, 0));
              ik(side + "UpLeg", side + "Leg", foot, fp, v(sign * 0.3, 0, 1));
              tilt(foot, 0, sign * 0.08, 0);
              let lower;
              if (wall) {
                const [p, r] = angles[walls[id][sign > 0 ? 0 : 1]],
                  ray = (deg) => v(sign * Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180), 0.09);
                dir(a, k, ray(p));
                lower = ray(r);
                dir(k, h, lower);
              } else {
                const right = sign > 0;
                let row;
                switch (id) {
                  // Two-handed kneading, round the dough, load a tray.
                  case 0:
                    row = path(
                      [0, 105, -135, 120],
                      [0.09, 81, -115, 158],
                      [0.19, 64, -174, 206],
                      [0.29, 81, -115, 155],
                      [0.39, 64, -174, 205],
                      [0.49, 92, -100, 171],
                      [0.6, 43, -125, 198],
                      [0.7, 87, -103, 182],
                      [0.83, 91, -80, 244],
                      [0.9, 93, -85, 244],
                      [1, 105, -135, 120],
                    );
                    break;
                  // Downbeat, lateral cue, cutoff.
                  case 1:
                    row = right
                      ? path(
                          [0, 109, -134, 135],
                          [0.17, 163, 152, 142],
                          [0.26, 55, -86, 182],
                          [0.34, 206, 70, 165],
                          [0.42, 54, -87, 182],
                          [0.51, 185, 129, 137],
                          [0.6, 75, -74, 171],
                          [0.73, 240, 119, 112],
                          [0.81, 31, 16, 184],
                          [0.92, 31, 16, 184],
                          [1, 109, -134, 135],
                        )
                      : path(
                          [0, 109, -134, 135],
                          [0.19, 236, -56, 121],
                          [0.34, 157, 31, 163],
                          [0.51, 260, 5, 121],
                          [0.72, 166, 88, 133],
                          [0.81, 32, 14, 174],
                          [0.92, 32, 14, 174],
                          [1, 109, -134, 135],
                        );
                    break;
                  case 2:
                    row = path(
                      [0, 127, -148, 123],
                      [0.2, 58, joy ? 73 : 139, joy ? 142 : 172],
                      [0.35, 58, joy ? 73 : 139, joy ? 142 : 172],
                      [0.41, 58, joy ? 65 : 130, joy ? 142 : 172],
                      [0.56, 58, joy ? 73 : 139, joy ? 142 : 172],
                      [0.72, 64, -44, 211],
                      [0.86, 64, -44, 211],
                      [1, 127, -148, 123],
                    );
                    break;
                  case 3: {
                    const a = 0.96 * Math.sin(3 * g);
                    row = path(
                      [0, 113, -124, 121],
                      [0.18, right ? -79 : 125, right ? 0 : -100, 129],
                      [0.26, 106, -122, 128],
                      [0.33, 107, 0, 187],
                      [0.71, 107, 0, 187],
                      [0.8, right ? 0 : 108, 0, right ? 222 : 186],
                      [0.89, 106, 0, 187],
                      [1, 113, -124, 121],
                    );
                    row[0] -= reach * 106 * (1 - Math.cos(a));
                    row[1] += reach * sign * 100 * Math.sin(a);
                    break;
                  }
                  case 4:
                    row = right
                      ? [227 + 27 * beats, 17 + 33 * sw, 128]
                      : [17 + Math.sin(7 * g) * 27, -132 + 55 * Math.cos(7 * g), 160];
                    break;
                  case 5:
                    row = right
                      ? path(
                          [0, 117, -141, 133],
                          [0.16, 25, -30, 169],
                          [0.32, 58, joy ? 35 : 103, joy ? 134 : 161],
                          [0.72, 58, joy ? 35 : 103, joy ? 134 : 161],
                          [0.8, 53, -23, 174],
                          [1, 117, -141, 133],
                        )
                      : path(
                          [0, 117, -141, 133],
                          [0.17, 32, 28, 165],
                          [0.33, 129, -182, 86],
                          [0.73, 100, -129, 131],
                          [0.87, 44, 55, 151],
                          [1, 117, -141, 133],
                        );
                    if (right) row[0] += 41 * reach * Math.sin(g * 9);
                    break;
                  case 6:
                    row = right
                      ? path(
                          [0, 119, -150, 114],
                          [0.18, 189, -60, 134],
                          [0.35, 56, -82, 172],
                          [0.56, 43, 173, 141],
                          [0.7, 164, 182, 85],
                          [0.89, 64, 139, 145],
                          [1, 119, -150, 114],
                        )
                      : path(
                          [0, 119, -150, 114],
                          [0.2, 179, 6, 137],
                          [0.4, 42, -112, 141],
                          [0.64, 55, 16, 163],
                          [0.86, 66, -16, 144],
                          [1, 119, -150, 114],
                        );
                    break;
                  case 7: {
                    let z = (t * 3) % 1;
                    row = [
                      39 + 232 * Math.pow(Math.sin(Math.PI * z), 3),
                      -50 + 19 * Math.sin(3 * g),
                      147 + 81 * Math.cos(3 * g),
                    ];
                    break;
                  }
                  case 8:
                    row = path(
                      [0, 149, -131, 72],
                      [0.17, 266, 77, 64],
                      [0.29, 178, 180, 51],
                      [0.41, 262, 46, 74],
                      [0.52, 28, 13, 201],
                      [0.6, 190, 20, 157],
                      [0.68, 28, 13, 201],
                      [0.76, 190, 20, 157],
                      [0.84, 28, 13, 201],
                      [1, 149, -131, 72],
                    );
                    break;
                  case 9:
                    row = path(
                      [0, 132, -153, 97],
                      [0.12, 132, -153, 97],
                      [0.22, 236, 4, 107],
                      [0.33, joy ? 102 : 123, joy ? 40 : 76, joy ? 107 : 138],
                      [0.73, joy ? 99 : 121, joy ? 43 : 75, joy ? 109 : 134],
                      [0.89, 191, -42, 154],
                      [1, 132, -153, 97],
                    );
                    break;
                }
                const pt = v(sign * row[0] * 0.001, row[1] * 0.001, row[2] * 0.001)
                  .applyQuaternion(q().setFromAxisAngle(v(0, 1, 0), yaw))
                  .add(world("LeftArm").add(world("RightArm")).multiplyScalar(0.5));
                lower = ik(a, k, h, pt, v(sign * 0.69, -1, -0.3));
              }
              dir(h, h + "Middle1", lower);
            }
          }
          if (isMoods) {
            const run = window.makeDance(T, gltf, b, home, v, q, tilt, dir, ik, world, joy);
            window.shoot = () => {
              const w = 384,
                cols = 9,
                rows = 5;
              const can = document.createElement("canvas");
              can.width = w * cols;
              can.height = w * rows;
              const ctx = can.getContext("2d");
              ren.setSize(w * 1.5, w * 1.5);
              const half = joy ? 0.143 : 0.206;
              Object.assign(cam, { top: half, bottom: -half, left: -half, right: half });
              cam.updateProjectionMatrix();
              for (let i = 0; i < cols * rows; i++) {
                const id = Math.floor(i / cols);
                run(id, (i % cols) / 8);
                const center = world("Head");
                cam.position.set(center.x * 0.77, center.y + (joy ? 0.021 : 0.033), 3);
                ren.render(s, cam);
                ctx.drawImage(ren.domElement, (i % cols) * w, Math.floor(i / cols) * w, w, w);
              }
              return can.toDataURL("image/webp", 0.963).split(",")[1];
            };
            return;
          }
          window.animateSheet = (id, head) => {
            const run = window.makeDance(T, gltf, b, home, v, q, tilt, dir, ik, world, joy);
            const w = head ? 286 : 432,
              h = head ? 286 : 486;
            const canvas = document.createElement("canvas");
            canvas.width = w * (head ? 4 : 8);
            canvas.height = h * (head ? 1 : 6);
            const ctx = canvas.getContext("2d");
            ren.setSize(w, h);
            const half = head ? (joy ? 0.105 : 0.164) : 0.5,
              top = head ? (joy ? 0.962 : 0.947) : 1.104;
            Object.assign(cam, { top, bottom: top - (2 * half * h) / w, left: -half, right: half });
            cam.updateProjectionMatrix();
            for (let i = 0; i < (head ? 4 : 48); i++) {
              run(id, head ? [0, 0.25, 0.389, 0.63][i] : i / 48);
              if (head) {
                const center = world("Head");
                cam.position.set(center.x, center.y + (joy ? 0.037 : 0.047) - (top - half), 3);
              }

              ren.render(s, cam);
              ctx.drawImage(ren.domElement, (i % 8) * w, Math.floor(i / 8) * h);
            }
            if (!head) {
              const alpha = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
              let clipped = 0;
              for (let y = 0; y < canvas.height; y++)
                for (let x = 0; x < canvas.width; x++)
                  if (
                    alpha[4 * (y * canvas.width + x) + 3] > 100 &&
                    (x % w === 0 || x % w === w - 1 || y % h === 0 || y % h === h - 1)
                  )
                    clipped++;
              if (clipped) console.error("Edge pixels: " + clipped + " id " + id);
            }
            return canvas.toDataURL("image/webp", 0.94).split(",")[1];
          };
          window.draw = (id, sample) => {
            const wall = id < 0,
              N = wall ? 20 : sample ? 6 : 60,
              cols = wall ? 5 : sample ? 6 : 10,
              w = wall ? 436 : 352,
              h = wall ? 488 : 384;
            const canvas = document.createElement("canvas");
            canvas.width = cols * w;
            canvas.height = (N / cols) * h;
            const ctx = canvas.getContext("2d");
            ren.setSize(w, h);
            const top = wall ? 1.14 : 1.094;
            Object.assign(cam, {
              top,
              bottom: wall ? -0.02 : joy ? 0.2 : 0.155,
              left: wall ? -0.52 : joy ? -0.41 : -0.43,
              right: wall ? 0.52 : joy ? 0.41 : 0.43,
            });
            cam.updateProjectionMatrix();
            for (let i = 0; i < N; i++) {
              const t = sample ? (i + 0.45) / N : i / N;
              pose(wall ? i : id, t, wall);
              gltf.scene.rotation.y = wall
                ? 0
                : (id === 7 ? 0.47 : id === 0 ? 0.37 : id === 2 ? -0.23 : 0.03) + 0.115 * Math.sin(2 * Math.PI * t);
              ren.render(s, cam);
              ctx.drawImage(ren.domElement, (i % cols) * w, Math.floor(i / cols) * h);
            }
            return canvas.toDataURL("image/webp", wall ? 0.95 : 0.9).split(",")[1];
          };
        },
        [fs.readFileSync(path.join(process.argv[2], "JoyRest-" + hero + "-Game.glb")).toString("base64"), moods],
      );
      if (moods) {
        const encoded = await page.evaluate(() => window.shoot());
        fs.writeFileSync(
          path.resolve(__dirname, "../../src/mechanics/freeze", hero.toLowerCase() + "-moods.webp"),
          Buffer.from(encoded, "base64"),
        );
      } else if (dance) {
        page.on("console", (m) => {
          if (m.type() === "error") console.error(m.text().slice(-1100));
        });
        const head = process.argv[3] === "head";
        for (let i = 0; i < (head ? 1 : 6); i++) {
          const out = hero.toLowerCase() + "-d" + i + ".webp";
          const dest = head ? out : path.resolve(__dirname, "../../src/mechanics/freeze", out);
          if (!head && fs.existsSync(dest) && !process.argv.includes("--replace")) continue;
          const encoded = await page.evaluate(([i, h]) => window.animateSheet(i, h), [i, head]);
          fs.writeFileSync(dest, Buffer.from(encoded, "base64"));
          console.log(hero, i, encoded.length);
        }
      } else
        for (let i = -1; i < keys.length; i++) {
          const dest = path.join(
            process.argv[3] ? "" : __dirname + "/art",
            hero.toLowerCase() + "-" + (keys[i] || "poses") + ".webp",
          );
          if (fs.existsSync(dest)) continue;
          const encoded = await page.evaluate(([n, s]) => window.draw(n, s), [i, !!process.argv[3]]);
          fs.writeFileSync(dest, Buffer.from(encoded, "base64"));
          console.log(hero, i, encoded.length);
        }
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
make().catch((e) => {
  console.error(e.message.slice(0, 400), e.stack?.split("\n").slice(-2));
  process.exitCode = 1;
});

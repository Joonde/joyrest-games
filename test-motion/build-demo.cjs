const es = require("esbuild"),
  fs = require("fs");
(async () => {
  const portable = process.env.MOTION_PORTABLE === "1";
  fs.cpSync("test-motion/duo/art", "test-motion/web/duo", { recursive: true });
  for (const game of ["memory", "freeze", "duo", "look"]) {
    if ((game === "duo" || game === "look") && portable) continue;
    const output = await es.build({
      bundle: true,
      entryPoints: [
        game === "look"
          ? "test-motion/duo/look.tsx"
          : game === "duo"
            ? "test-motion/duo/app.tsx"
            : game === "memory"
              ? "test-motion/lab.tsx"
              : "test-motion/freeze.tsx",
      ],
      loader: { ".webp": portable ? "dataurl" : "file" },
      assetNames: "[name]",
      publicPath: "/motion",
      write: false,
      outdir: "portable",
      jsx: "automatic",
      minify: true,
      define: { "process.env.NODE_ENV": '"production"' },
      plugins: [
        {
          name: "offline",
          setup(build) {
            build.onResolve({ filter: /^\.\.\/\.\.\/data$/ }, () => ({ namespace: "local", path: "mock" }));
            build.onLoad({ filter: /.*/, namespace: "local" }, () => ({
              contents: "export const clock={offset:()=>0,sync:async()=>0}",
            }));
          },
        },
      ],
    });
    for (const file of output.outputFiles) {
      if (file.path.endsWith(".webp"))
        fs.writeFileSync("test-motion/web/" + require("node:path").basename(file.path), file.contents);
    }
    const text = (ext) => output.outputFiles.find((a) => a.path.endsWith(ext)).text;
    const fonts = [400, 600]
      .flatMap((n) =>
        ["cyrillic", "latin"].map(
          (k) =>
            "@font-face{font-family:Jost;font-weight:" +
            n +
            ";src:url(data:font/woff2;base64," +
            fs.readFileSync("public/fonts/jost-" + k + "-" + n + "-normal.woff2").toString("base64") +
            ') format("woff2");unicode-range:' +
            (k === "latin" ? "U+0000-00FF,U+2000-206F" : "U+0400-052F,U+2116") +
            "}",
        ),
      )
      .join("");
    const notice = [
      "public/fonts/OFL.txt",
      ...(game === "duo" ? ["test-motion/web/QRCODE-LICENSE.txt", "test-motion/web/DIJKSTRA-LICENSE.txt"] : []),
      "node_modules/react/LICENSE",
      "node_modules/react-dom/LICENSE",
      "node_modules/scheduler/LICENSE",
    ]
      .map((p) => fs.readFileSync(p, "utf8"))
      .join("\n")
      .replaceAll("--", "—");
    fs.writeFileSync(
      "test-motion/web/" + game + ".html",
      '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>JoyRest • ' +
        (game === "look"
          ? "Эмоции и стены"
          : game === "duo"
            ? "Игры с Джой и Искрой"
            : game === "memory"
              ? "Запомни движение"
              : "Замри!") +
        "</title><!--" +
        notice +
        "--><style>" +
        fonts +
        text(".css") +
        '</style><body><div id="room"></div><script>' +
        text(".js").replaceAll("</script", "<\\/script") +
        "</script></body></html>",
    );
  }
})();

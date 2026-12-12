// Functions run inside the same renderer as the wall and mime plates.
module.exports = function danceTools(T, gltf, b, home, v, q, tilt, dir, ik, world, joy) {
  const expression = { value: new T.Vector3() };
  gltf.scene.traverse((mesh) => {
    if (!mesh.isMesh) return;
    // Use bind-space face coordinates so brows, cheeks and lips follow the skinned head.
    mesh.material.onBeforeCompile = (shader) => {
      shader.uniforms.expression = expression;
      const shared = `
 uniform vec3 expression;
 varying vec3 bindFace;
 const bool isJoy=${joy ? "true" : "false"};
 `;
      shader.vertexShader =
        shared +
        shader.vertexShader.replace(
          "#include <begin_vertex>",
          `
 #include <begin_vertex>
 bindFace=position*1000.;
 float ax=abs(bindFace.x);
 float height=bindFace.y;
 float z=bindFace.z;
 float smile=expression.x;
 float mouth=isJoy ? 839.0 : 721.0;
 float width=isJoy?14.:30.;
 float lipX=ax/width;
 float brow=exp(-pow(abs((height-(isJoy?890.:817.))/(isJoy?6.8:11.)),2.)-pow(abs((ax-(isJoy?24.:48.))/width),2.));
 float front=smoothstep(isJoy?63.:78.,isJoy?75.:99.,z);
 float lips=exp(-pow(abs((height-mouth)/(isJoy?9.:13.)),2.)-pow(abs(lipX*.7),4.));
 float cheek=exp(-pow(abs((height-mouth-width*.83)/width),2.)-pow(abs((lipX-1.6)),2.));
 float skin=front*(1.-smoothstep(isJoy?95.:132.,isJoy?102.:145.,z));
 transformed.y+=skin*width*.001*(smile*(.36*lips*min(lipX,1.)-.047*lips+.123*cheek)+expression.z*brow*.18);
 transformed.x+=skin*.00013*width*lips*sign(bindFace.x)*smile;
 transformed.z+=skin*.000075*width*smile*cheek;
 `,
        );
      shader.fragmentShader =
        shared +
        shader.fragmentShader
          .replace(
            "#include <map_fragment>",
            `
 #include <map_fragment>
 vec3 pt=bindFace;float w=isJoy?14.:30.;
 float eyeX=(abs(pt.x+(isJoy?0.:4.))-(isJoy?24.:47.))/(isJoy?15.7:32.);
 float eyeY=(pt.y-(isJoy?872.:777.))/(isJoy?8.7:21.);
 float arc=1.-eyeX*eyeX;
 float blink=expression.y;
 float mask=(1.-smoothstep(1.05,1.16,length(vec2(eyeX,eyeY))))*smoothstep(isJoy?51.:58.,isJoy?66.:76.,pt.z);
 float edge=-.35+.32*arc;
 float lid=1.28*(1.-blink)+blink*edge;
 float occlusion=mask*max(smoothstep(lid-.10,lid+.04,eyeY+blink*.86),smoothstep(.75,.95,blink));
 vec3 lidColor=isJoy?vec3(.78,.389,.24):vec3(.54,.137,.071);
 float lash=(1.-smoothstep(.071,.17,abs(eyeY-edge)))*smoothstep(.5,.91,blink)*mask;
 diffuseColor.rgb=mix(diffuseColor.rgb,lidColor,occlusion);
 diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.028,.008,.015),lash);
 float u=pt.x/w;
 float vv=(pt.y-(isJoy?839.:721.))/w-.18*u*u;
 float opening=max(0.,expression.x-.27)*.18*(1.-u*u);
 if(abs(u)<.98&&pt.z>(isJoy?76.:99.)&&opening>.001){
 float l=1.-smoothstep(opening*.52,opening+.02,abs(vv+.024));
 vec3 lip=mix(vec3(.33,.046,.039),vec3(.98,.85,.73),smoothstep(-.06,.02,vv));
 diffuseColor.rgb=mix(diffuseColor.rgb,lip,l*.90);
 }
 `,
          )
          .replace(
            "#include <roughnessmap_fragment>",
            "#include <roughnessmap_fragment>\n roughnessFactor=mix(roughnessFactor,.94,occlusion);",
          );
    };
  });
  const sin = Math.sin,
    cos = Math.cos,
    pi = Math.PI,
    pow = Math.pow;
  function smooth(x) {
    x = Math.min(1, Math.max(0, x));
    return x * x * (3 - 2 * x);
  }
  function motion(id, t) {
    // Four beat bars share the same contact pose. One planted foot supports the weight transfer.
    const a = 2 * pi * t,
      rock = sin(a),
      side = sin(a * 2),
      strong = pow(sin(a), 2),
      bounce = pow(sin(2 * a), 2);
    // The pelvis leads the shoulders. All offsets return to zero at the cut between bars.
    const lead = rock + 0.16 * sin(2 * a) * strong;
    const follow = rock - 0.24 * sin(2 * a) * strong;
    const roll = sin(4 * a - 0.48) * strong;
    const weight = lead * (id === 0 ? 0.066 : id === 5 ? 0.031 : 0.042);
    const bend = (id === 3 ? 0.07 : 0.022) * bounce + 0.015 + strong * 0.012;
    const twist = (id === 2 ? 0.37 : id === 4 ? 0.31 : 0.15) * rock;
    const lean = follow * (id === 1 ? 0.146 : 0.077);
    b.Hips.position.copy(home.Hips).add(v(weight, -bend, 0));
    tilt("Hips", 0.015 + 0.037 * bounce, -twist * 0.56, 0.118 * lead + 0.029 * side);
    tilt("Spine", 0.055 * bounce, twist * 0.4, -lean * 0.4);
    tilt("Spine1", 0.085 * bounce, twist * 0.76, -lean * 0.7);
    tilt("Spine2", 0.08 * bounce + 0.033 * roll, twist - 0.061 * side, -lean + 0.043 * side);
    const faceYaw = (id === 2 ? 0.24 : 0.084) * rock;
    tilt("Neck", -0.08 * strong + 0.05 * bounce, faceYaw, -0.09 * rock);
    tilt(
      "Head",
      -0.031 + 0.083 * sin(4 * a) - 0.053 * strong,
      faceYaw + 0.045 * sin(a * 2),
      -0.14 * rock + 0.034 * side,
    );
    tilt("Ponytail", 0.06 + 0.14 * sin(4 * a - 0.6), faceYaw + 0.25 * side, -0.17 * sin(a - 0.55));
    const blinkAt = [0.39, 0, 0.79, 0, 0.36, 0][id];
    const blink = blinkAt ? Math.exp(-pow((t - blinkAt) / 0.029, 2)) : 0;
    expression.value.set(0.31 + strong * (id === 1 ? 0.68 : 0.53), blink, 0.18 + 0.66 * strong + 0.18 * side);
    for (const sign of [-1, 1]) {
      const part = sign > 0 ? "Left" : "Right",
        k = part + "Leg",
        foot = part + "Foot",
        arm = part + "Arm",
        elbow = part + "ForeArm",
        hand = part + "Hand";
      const shoulder = sign * (0.048 + 0.1 * Math.max(0, sign * follow) + 0.053 * roll) * strong;
      tilt(part + "Shoulder", 0.04 * roll, twist - 0.092 * side, -lean + 0.036 * side + shoulder);
      const h = Math.max(0, rock * sign),
        off = Math.max(0, -rock * sign);
      const stride = id === 0 ? 0.084 : id === 3 ? 0.016 : 0.029;
      const sweep = strong > 0 && h > 0 ? smooth((0.5 - Math.abs(t * 2 - (sign > 0 ? 0.5 : 1.5))) * 2.65) : 0;
      const lift = (h > 0 ? bounce : 0) * 0.036 + (id === 5 ? 0.103 : 0.036) * off * off;
      const fp = home[foot]
        .clone()
        .add(
          v(sign * (0.009 + stride * sweep - 0.025 * off * off), 0.001 + lift, (id === 5 ? 0.128 : 0.049) * off * off),
        );
      ik(part + "UpLeg", k, foot, fp, v(sign * 0.28, 0, 1));
      tilt(foot, lift * 1.35, sign * 0.08, 0);
      const start = v(sign * 0.31, -0.92, 0.17),
        rest = v(sign * 0.35, -0.65, 0.66);
      const swing = strong + Math.min(0.8, bounce * 0.5) * (1 - strong);
      let up = start.clone(),
        fore = rest.clone();
      switch (id) {
        case 0:
          up = v(sign * 0.65, -0.88, 0.18 + 0.36 * off);
          fore = v(-sign * 0.4, 0.6 * off + 0.27, 0.93);
          break; // step touch
        case 1:
          up = v(sign * 0.82, 0.81 * h - 0.14, 0.13);
          fore = v(sign * 0.28, 1, 0.2);
          break; // alternating reaches
        case 2:
          up = v(sign * 0.84, -0.36 + 0.63 * h, 0.26 + 0.35 * off);
          fore = v(sign * (1.1 * h - 0.55 * off), 0.55 * h + 0.22, 0.31 + 0.64 * off);
          break;
        case 3:
          up = v(sign * 0.48, -0.64, 0.52);
          fore = v(sign * 0.17, 0.32 + 0.77 * bounce, 0.82);
          break;
        case 4:
          up = v(sign * 0.37, -0.7, 0.32 + 0.6 * h);
          fore = v(sign * (0.48 - 0.8 * h), 0.24 + 0.38 * off, 0.82);
          break;
        case 5:
          up = v(sign * 0.58, -0.34, 0.73);
          fore = v(-sign * 0.65, 0.75, 0.4);
          break;
      }
      // Resolve each segment from the shoulder to the wrist. The wrists lag the beat.
      const reach = Math.min(1, swing * 1.32);
      const u = start.lerp(up, reach),
        l = rest.lerp(fore, Math.min(1, swing * 1.1));
      u.y += 0.09 * roll + 0.1 * follow * sign;
      l.z += 0.11 * roll;
      dir(arm, elbow, u);
      dir(elbow, hand, l);
      dir(hand, hand + "Middle1", l.clone().add(v(0.11 * side, 0.14 * follow, 0.06)));
    }
  }
  return motion;
};

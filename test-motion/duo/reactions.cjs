module.exports = function reactionTools(T, gltf, b, home, v, q, tilt, dir, ik, world, joy) {
  // Expressions are painted in the original head coordinates, before skinning.
  const mood = { value: new T.Vector4() },
    eyes = { value: new T.Vector4() };
  gltf.scene.traverse((mesh) => {
    if (!mesh.isMesh) return;
    mesh.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { mood, eyes });
      const header = `
      uniform vec4 mood;
      uniform vec4 eyes;
      varying vec3 face;
      const bool joy=${joy ? "true" : "false"};
      `;
      shader.vertexShader =
        header +
        shader.vertexShader.replace(
          "#include <begin_vertex>",
          `
      #include <begin_vertex>
      face=position*1000.;
      float ax=abs(face.x), y=face.y, z=face.z;
      float w=joy?14.:30., u=ax/w;
      float front=smoothstep(joy?56.:70.,joy?73.:92.,z)*(1.-smoothstep(joy?96.:132.,joy?102.:145.,z));
      float browX=(ax-(joy?24.:48.))/w;
      float brow=exp(-pow(abs((y-(joy?890.:817.))/(joy?8.:16.)),2.)-pow(abs(browX*.80),4.));
      float cheek=exp(-pow(abs((y-(joy?852.:749.))/w),2.)-pow(abs((u-1.6)),2.));
      float lip=exp(-pow(abs((y-(joy?839.:721.))/w),2.)-pow(abs(u*.69),4.));
      float eye=exp(-pow(abs((y-(joy?871.:775.))/w),2.)-pow(abs(browX),2.));
      float side=face.x<0.?eyes.x:eyes.y;
      float squint=side*eye;
      float amount=mood.x;
      transformed.y+=front*w*.001*(brow*(eyes.z*.43+eyes.w*browX*.55)+cheek*(.11*amount+.07*side)+lip*(.13*amount*(min(u,1.)-.35)-.09*mood.y)+mood.z*eye*.085);
      transformed.x+=front*w*.000085*lip*sign(face.x)*amount;
      transformed.z+=front*w*.000075*(cheek*amount-.75*squint);
      `,
        );
      shader.fragmentShader =
        header +
        shader.fragmentShader
          .replace(
            "#include <map_fragment>",
            `
      #include <map_fragment>
      vec3 pt=face;
      float w=joy?14.:30.;
      float u=pt.x/w,v=(pt.y-(joy?839.:721.))/w;
      float ex=(abs(pt.x+(joy?0.:4.))-(joy?24.:47.))/(joy?15.7:32.);
      float ey=(pt.y-(joy?872.:777.))/(joy?8.7:21.);
      float blink=pt.x<0.?eyes.x:eyes.y;
      float f=smoothstep(joy?49.:58.,joy?65.:78.,pt.z);
      float region=(1.-smoothstep(1.0,1.19,length(vec2(ex*.88,ey*.81))))*f;
      float edge=(.12-.46*ex*ex)*mix(1.,-.91,mood.w);
      float lid=mix(1.42,edge,blink);
      float cover=region*max(smoothstep(lid-.12,lid+.03,ey),smoothstep(.72,.95,blink));
      vec3 skin=joy?vec3(.80,.39,.25):vec3(.558,.122,.054);
      vec3 eyelid=skin*mix(1.,.79,smoothstep(-.4,.78,ey));
      float stroke=(1.-smoothstep(.065,.175,abs(ey-edge)))*smoothstep(.58,.88,blink)*region;
      diffuseColor.rgb=mix(diffuseColor.rgb,eyelid,cover);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.029,.006,.014),stroke);
      float blush=exp(-pow(abs((abs(u)-1.78)*1.41),2.)-pow(abs((v-1.09)*2.5),2.))*f;
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.94,.066,.094),blush*(.08+.20*max(mood.x,0.)+.12*mood.z));
      float regionLip=0.;
      if(abs(u)<1.48 && abs(v)<1.1 && pt.z>(joy?76.:99.)){
        float o=mood.z;
        float smile=mood.x;
        float width=1.+.11*smile-.55*o;
        float x=u/width;
        float a=abs(x);
        float yy=v-(.052+.16*smile-.05*o)*x*x+.045+.045*o;
        regionLip=1.-smoothstep(.86,1.14,length(vec2(u*.83,(v-.056)*1.92)));
        diffuseColor.rgb=mix(diffuseColor.rgb,skin,regionLip);
        float h=mix(max(0.,1.-x*x),sqrt(max(0.,1.-x*x)),o);
        float height=mood.y;
        float top=(.068+height*mix(.17,.50,o))*h;
        float bot=-(.068+height*mix(.52,.52,o))*h;
        float inside=(1.-smoothstep(-.022,.03,max(max(yy-top,bot-yy),a-1.)));
        float rim=(1.-smoothstep(.0,.11,max(max(yy-top,bot-yy),a-.98)));
        vec3 lip=joy?vec3(.60,.065,.065):vec3(.34,.038,.03);
        diffuseColor.rgb=mix(diffuseColor.rgb,lip,rim*.79);
        vec3 tint=mix(vec3(.091,.009,.021),vec3(.24,.012,.029),h);
        tint=mix(tint,vec3(.96,.14,.18),1.-smoothstep(-.03,.03,yy-bot-.21*height+.5*x*x));
        float teeth=smoothstep(.15,.55,height)*smoothstep(-.025,.018,yy+.065-.19*x*x)*(1.-smoothstep(.08,.70,o));
        tint=mix(tint,vec3(.99,.88,.79),teeth);
        diffuseColor.rgb=mix(diffuseColor.rgb,tint,inside);
      }
      `,
          )
          .replace(
            "gl_FragColor = vec4( outgoingLight, diffuseColor.a );",
            `
      float soften=max(cover*.93,regionLip*.95);
      vec3 softLight=diffuseColor.rgb*(joy?vec3(1.,.98,1.02):vec3(.91,.90,1.));
      gl_FragColor = vec4(mix(outgoingLight,softLight,soften),diffuseColor.a);
      `,
          )
          .replace(
            "#include <roughnessmap_fragment>",
            "#include <roughnessmap_fragment>\n roughnessFactor=mix(roughnessFactor,.97,max(cover,regionLip));",
          );
    };
  });
  const lerp = (a, b, t) => a + (b - a) * t;
  // Smile, jaw, rounded lips, sad lids, left/right blink, lifted & slanted brows.
  const poses = [
    [0.03, 0.01, 0, 0, 0, 0, -0.55, 0.7],
    [-0.15, 0.85, 1, 0, 0, 0, 1.48, -0.09],
    [1.32, 0.97, 0, 0, 1, 1, 1, 0.08],
    [-1.77, 0.035, 0.28, 1, 0.21, 0.21, 0.17, -0.92],
    [1.04, 0.45, 0, 0, joy ? 0 : 1, joy ? 1 : 0, 0.74, -0.24],
  ];
  const neutral = [0.23, 0.11, 0, 0, 0, 0, 0.0, 0];
  return (id, t) => {
    const step = (x) => {
      x = Math.max(0, Math.min(x, 1));
      return x * x * (3 - 2 * x);
    };
    const pulse = Math.sin(Math.PI * t);
    const scale = step(t * 1.52);
    const d = scale + 0.09 * Math.sin(Math.PI * (t - 0.42) * 2) * pulse;
    const p = neutral.map((x, k) => lerp(x, poses[id][k], scale));
    if (id === 2) p[4] = p[5] = step((t - 0.55) * 3.1);
    if (id === 4) p[joy ? 5 : 4] = step((t - 0.55) * 3.55);
    mood.value.fromArray(p);
    eyes.value.fromArray(p, 4);
    const side = joy ? 1 : -1;
    const yaw = [-0.08, 0.075, -0.12, 0.22, -0.16][id] * side;
    const roll = [0.018, -0.115, 0.137, -0.21, 0.244][id] * side;
    const pitch = [0.127, -0.12, -0.12, 0.18, 0.018][id];
    const hip = side * [0.012, -0.01, 0.026, -0.034, 0.035][id] * d;
    const shoulder = [0.005, 0.028, 0.03, -0.021, 0.021][id] * d;
    const bob = [-0.02, 0.02, 0.031, -0.04, 0.014][id] * d - 0.018 * pulse;
    b.Hips.position.copy(home.Hips).add(v(hip, bob - 0.04, 0));
    tilt("Hips", 0.02, -0.08 * side * d, -hip * 2);
    tilt("Spine", 0.04 * pulse, yaw * 0.45 * d, roll * 0.21 * d);
    tilt("Spine1", 0.032 * pulse, yaw * 0.73 * d, roll * 0.45 * d);
    tilt("Spine2", 0.05 * pulse - pitch * d * 0.1, yaw * d, roll * 0.53 * d);
    tilt("Neck", pitch * d * 0.7, yaw * d, roll * 0.7 * d);
    tilt("Head", pitch * d + 0.047 * pulse, yaw * d * 0.79, roll * d);
    tilt("Ponytail", 0.1 + 0.36 * pulse, yaw * d, roll * d + 0.28 * side * pulse);
    for (const sign of [-1, 1]) {
      const part = sign > 0 ? "Left" : "Right",
        arm = part + "Arm",
        elbow = part + "ForeArm",
        hand = part + "Hand";
      tilt(part + "Shoulder", 0, yaw * d, sign * shoulder * 9 + roll * 0.53 * d);
      const lead = sign === side;
      const u = [
        v(sign * 0.64, -0.8, 0.29),
        v(sign * 0.84, -0.63, 0.32),
        v(sign * 0.74, 0.93, 0.12),
        v(sign * 0.2, -1, 0.1),
        lead ? v(sign * 0.83, -0.65, 0.23) : v(sign * 0.66, -0.91, 0.16),
      ][id];
      const lower = [
        v(-sign * 0.32, 0.83, 0.85),
        v(-sign * 0.56, 1, 0.25),
        v(-sign * 0.06, 1, 0.13),
        v(sign * 0.59, 0.05, 0.79),
        lead ? v(-sign * 0.38, 1, 0.15) : v(-sign * 0.45, -0.66, 0.25),
      ][id];
      dir(arm, elbow, v(sign * 0.38, -0.95, 0.16).lerp(u, d));
      const l = v(sign * 0.39, -0.6, 0.57).lerp(lower, step(t * 1.21));
      dir(elbow, hand, l);
      dir(hand, hand + "Middle1", l.clone().add(v(0.19 * pulse, 0.05, 0.06)));
    }
  };
};

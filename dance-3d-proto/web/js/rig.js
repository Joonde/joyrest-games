// ЕДИНСТВЕННОЕ место, которое знает модель. Смена модели = новый файл .glb + новая таблица ниже.
//
// Таблица bones: строка на кость модели (сверху вниз по иерархии):
//   bone  — имя кости в glb (сравнение без регистра, без «:», «_», пробелов; префикс вроде mixamorig можно не писать —
//           ищется кость, имя которой ЗАКАНЧИВАЕТСЯ на это имя);
//   at    — точка контракта, в которой стоит начало этой кости в позе покоя модели (T/A-поза). По этим точкам
//           считаются направления «как в покое» и рост модели;
//   drive — чем кость управляется (по точкам контракта):
//     root  — таз: положение = pelvis, поворот: линия бёдер r_hip→l_hip + вверх pelvis→spine;
//     frame — [a,b] главное направление a→b, side [c,d] — поперечное c→d (крутит кость вокруг главного);
//     limb  — [a,b,c]: кость a→b, плоскость сгиба по точке c (локоть/колено — шарнир, рука не «скручивается»),
//             bend — куда уходит c при сгибе в позе покоя ('forward' локоть, 'back' колено), part 1|2 — верх/низ;
//     head  — head_up/head_forward из данных (в покое голова прямо, лицо вперёд); нет — neck→head + линия плеч;
//     hand  — точки кисти (середина ладони/кончик/ребро); нет — кисть следует за предплечьем;
//     foot  — пятка→носок из feet (без крена); нет — стопа следует за голенью.
//   Кости, которых нет в таблице (пальцы, глаза, носки), остаются как в позе покоя относительно родителя.
export const RIGS = {
  xbot: {
    title: 'Xbot (временная модель three.js)',
    file: 'models/Xbot.glb',
    accentMaterials: ['Beta_Joints'],   // вторичный цвет в «Неоне»; остальное — основной цвет
    bones: [
      { bone: 'Hips',           at: 'pelvis',     drive: { root: true } },
      { bone: 'Spine',                            drive: { frame: ['pelvis', 'spine'], side: ['r_hip', 'l_hip', 'r_shoulder', 'l_shoulder'] } },
      { bone: 'Spine1',         at: 'spine',      drive: { frame: ['spine', 'thorax'], side: ['r_shoulder', 'l_shoulder'] } },
      { bone: 'Spine2',                           drive: { frame: ['spine', 'thorax'], side: ['r_shoulder', 'l_shoulder'] } },
      { bone: 'Neck',           at: 'thorax',     drive: { frame: ['thorax', 'neck'], side: ['r_shoulder', 'l_shoulder'] } },
      { bone: 'Head',           at: 'neck',       drive: { head: true } },
      { bone: 'HeadTop_End',    at: 'head' },   // необязательна: нет — макушка достраивается по шее и голове
      { bone: 'LeftShoulder',                     drive: { frame: ['thorax', 'l_shoulder'], side: ['pelvis', 'thorax'] } },
      { bone: 'LeftArm',        at: 'l_shoulder', drive: { limb: ['l_shoulder', 'l_elbow', 'l_wrist'], bend: 'forward', part: 1 } },
      { bone: 'LeftForeArm',    at: 'l_elbow',    drive: { limb: ['l_shoulder', 'l_elbow', 'l_wrist'], bend: 'forward', part: 2 } },
      { bone: 'LeftHand',       at: 'l_wrist',    drive: { hand: 0 } },
      { bone: 'RightShoulder',                    drive: { frame: ['thorax', 'r_shoulder'], side: ['pelvis', 'thorax'] } },
      { bone: 'RightArm',       at: 'r_shoulder', drive: { limb: ['r_shoulder', 'r_elbow', 'r_wrist'], bend: 'forward', part: 1 } },
      { bone: 'RightForeArm',   at: 'r_elbow',    drive: { limb: ['r_shoulder', 'r_elbow', 'r_wrist'], bend: 'forward', part: 2 } },
      { bone: 'RightHand',      at: 'r_wrist',    drive: { hand: 1 } },
      { bone: 'LeftUpLeg',      at: 'l_hip',      drive: { limb: ['l_hip', 'l_knee', 'l_ankle'], bend: 'back', part: 1, foot: 0 } },
      { bone: 'LeftLeg',        at: 'l_knee',     drive: { limb: ['l_hip', 'l_knee', 'l_ankle'], bend: 'back', part: 2, foot: 0 } },
      { bone: 'LeftFoot',       at: 'l_ankle',    drive: { foot: 0 } },
      { bone: 'RightUpLeg',     at: 'r_hip',      drive: { limb: ['r_hip', 'r_knee', 'r_ankle'], bend: 'back', part: 1, foot: 1 } },
      { bone: 'RightLeg',       at: 'r_knee',     drive: { limb: ['r_hip', 'r_knee', 'r_ankle'], bend: 'back', part: 2, foot: 1 } },
      { bone: 'RightFoot',      at: 'r_ankle',    drive: { foot: 1 } },
      // вспомогательные точки покоя (сами не управляются): носок стопы, костяшки кисти
      { bone: 'LeftToeBase',      at: 'l_toe' },      { bone: 'RightToeBase',     at: 'r_toe' },
      { bone: 'LeftHandMiddle1',  at: 'l_knuckle' },  { bone: 'RightHandMiddle1', at: 'r_knuckle' },
      { bone: 'LeftHandIndex1',   at: 'l_index' },    { bone: 'RightHandIndex1',  at: 'r_index' },
      { bone: 'LeftHandPinky1',   at: 'l_pinky' },    { bone: 'RightHandPinky1',  at: 'r_pinky' },
    ],
  },
};
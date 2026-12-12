/* FingerSpeak sequence sampling and rejection helpers. No camera or DOM dependency. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NF_fingerspeakSignal = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  var RAW_LEN = 128, FEATURE_LEN = 201;
  var POSE_OPEN = 80, POSE_CLOSED = 60;
  // Learned pose reader (scripts/validation/learn-hands.mjs): softmax regression on the hand-shape
  // numbers below (singleFeatures + finger openness), trained on HandsDataset training photos only.
  // Held out, it names the right pose for 99.4% (HandsDataset test) and 98.6% (Google RPS) of the
  // hands the detector found, wrong pose 0.6% / 0.5%; the finger-openness rule alone: 93.9% / 93.0%.
  // minP 0.9 rather than the 0.5 the training folds allowed: 0.5 was 0.3 points better on the
  // five trained poses but named a pose on 94% of RPS "none" photos (other hand shapes) against 81%.
  // Below minP the rule answers, which names a pose only when every finger is clearly open or folded.
  var POSE_MODEL = {"minP":0.9,"labels":["Closed fingers","Index extended","Two fingers extended","Three fingers extended","Open palm"],"mean":[0,0,0,-0.16737,0.21539,-0.02254,-0.25326,0.54802,-0.01791,-0.19822,0.79335,-0.00648,-0.10915,0.94734,0.00039,-0.17202,1.01177,-0.00331,-0.1706,1.38162,-0.00118,-0.16874,1.45378,-0.00209,-0.16154,1.5259,-0.00326,0,1,0,0.0408,1.3748,-0.00316,0.04061,1.40393,-0.01626,0.04624,1.47667,-0.02474,0.15954,0.90206,-0.00044,0.22139,1.17078,-0.0112,0.20035,1.11725,-0.02681,0.18953,1.13759,-0.03324,0.3049,0.74534,-0.00331,0.35685,0.91236,-0.01642,0.3385,0.86275,-0.02547,0.33139,0.86699,-0.02978,0.84623,0.8802,0.73127,0.96142,0.69527,0.94609,0.64474,0.91738,0.64992,0.91062,0.85297,0.95772,0.86919,0.82001,0.54247,0.84205,1.04066,0.43681,0.74852,0.34387,0.78348,0.63781,0.60951,0.51172,0.50808],"sd":[0,0,0,0.05132,0.06886,0.16164,0.09062,0.14025,0.22388,0.17819,0.20071,0.26299,0.28175,0.24041,0.29222,0.03139,0.05758,0.0355,0.06042,0.15494,0.12907,0.08141,0.38822,0.20408,0.09723,0.59761,0.23977,0,0,0,0.05754,0.15429,0.11491,0.07586,0.46644,0.17362,0.09358,0.68518,0.18461,0.02707,0.04502,0.00535,0.07148,0.19761,0.14814,0.10857,0.4774,0.19014,0.1404,0.67729,0.18306,0.05421,0.08089,0.0355,0.10105,0.19226,0.1478,0.1561,0.36401,0.18539,0.19783,0.51142,0.18787,0.09238,0.0879,0.32767,0.02872,0.34478,0.05279,0.33355,0.07794,0.32223,0.08559,0.45347,0.47141,0.41709,0.36752,0.49281,0.5562,0.53023,0.45916,0.5104,0.27567,0.19764,0.47351,0.47912,0.47648,0.46062],"W":[[0,0,0,-0.2588,0.13443,-0.00321,-0.1445,0.28484,-0.02367,-0.00915,0.28062,-0.0288,0.01086,0.23488,-0.02741,-0.18265,0.15248,-0.03592,0.08916,-0.23594,-0.00524,0.03672,-0.38748,-0.04014,-0.02167,-0.38491,-0.05129,0,0,0,0.01939,-0.26331,0.05232,-0.11935,-0.23384,0.01902,-0.17016,-0.19128,0.03293,0.15228,-0.03935,-0.10385,0.03499,-0.092,-0.00992,-0.10144,-0.13411,-0.00917,-0.12617,-0.11515,0.02103,0.15242,0.00076,-0.03592,0.01775,0.00599,-0.04272,-0.07798,-0.08339,-0.03707,-0.10101,-0.08504,-0.00762,-0.03327,0.01117,-0.4048,-0.09433,-0.17647,-0.12777,-0.18195,-0.02768,-0.22175,0.06168,-0.30457,-0.17621,-0.13481,-0.05624,-0.38455,-0.37718,-0.38707,-0.11981,-0.15558,-0.11217,0.01456,-0.35308,-0.13561,-0.12857,-0.12906,0.062],[0,0,0,0.16353,0.02964,0.01048,0.07624,-0.04626,0.04071,0.00845,-0.02198,0.0529,0.02063,0.01807,0.05017,-0.07126,0.09857,0.02642,0.00493,0.28953,0.00249,0.05674,0.31636,0.03717,0.09395,0.29373,0.04863,0,0,0,0.07695,-0.13433,-0.08881,-0.04488,-0.22831,-0.05636,-0.14606,-0.28174,-0.0749,0.10695,-0.05434,0.03289,-0.00955,-0.10778,-0.00266,-0.06232,-0.11215,0.01378,-0.08212,-0.12158,-0.00416,0.13033,-0.01474,0.02642,0.00741,-0.0787,0.04207,-0.00931,-0.08221,0.05319,-0.01031,-0.08258,0.03929,0.0603,-0.0187,0.25059,0.02613,-0.27322,-0.15192,-0.05128,-0.19298,0.00906,-0.26147,0.14489,-0.30759,-0.0116,0.01345,0.59077,0.37581,0.32891,-0.25728,-0.29759,-0.1054,0.08187,0.21534,-0.32728,-0.10117,-0.07989,-0.06044],[0,0,0,0.00045,-0.03974,-0.0013,0.04276,-0.03152,0.00193,0.06354,-0.05358,0.00841,0.05682,-0.04313,0.01457,-0.03703,0.00387,0.03462,-0.07505,0.03255,0.00617,-0.09085,0.02037,-0.00133,-0.09606,0.01795,-0.00643,0,0,0,0.12475,0.16127,0.00446,0.26337,0.17238,0.00194,0.33828,0.1789,0.00611,0.02935,-0.05695,0.02139,-0.00912,-0.15069,-0.02647,-0.12588,-0.17362,-0.03979,-0.18638,-0.18874,-0.04589,-0.01795,-0.04423,0.03462,-0.07484,-0.1226,-0.01783,-0.12419,-0.1298,-0.03374,-0.1549,-0.1291,-0.04685,-0.07578,0.06538,0.01693,-0.04095,0.17403,-0.01238,-0.17705,-0.0739,-0.03489,0.00821,0.04771,0.1589,-0.22513,-0.0092,-0.15239,0.18136,0.11654,0.53048,0.34766,-0.28238,-0.0574,0.01486,0.18519,-0.21549,-0.05051,-0.14267],[0,0,0,0.08856,-0.194,0.00621,0.05708,-0.27065,-0.00928,-0.05058,-0.21606,-0.01636,0.00782,-0.1087,-0.03372,0.17304,-0.20823,0.00972,-0.002,-0.24552,0.00196,0.025,-0.20499,0.02459,0.07249,-0.21145,0.03583,0,0,0,-0.13883,0.1653,-0.04461,-0.10033,0.17788,-0.04035,-0.05898,0.19038,-0.05111,-0.11463,0.05738,0.02582,0.02813,0.21447,-0.01401,0.15474,0.24863,-0.00161,0.20508,0.25285,-0.01533,-0.11763,0.00315,0.00972,-0.03866,0.04517,0.01734,-0.03864,0.01195,0.02361,-0.03654,-0.03512,0.01974,0.07889,-0.09834,-0.17136,-0.23224,0.14567,0.1043,0.2084,0.08122,-0.17351,0.07279,-0.22285,0.18069,0.17046,-0.23318,0.33454,0.16253,0.24614,-0.05927,0.28242,0.74779,0.01824,-0.25613,0.15155,0.23497,-0.20389,0.07505],[0,0,0,0.00627,0.06966,-0.01218,-0.03158,0.06359,-0.0097,-0.01227,0.011,-0.01615,-0.09613,-0.10113,-0.00362,0.11791,-0.04669,-0.03484,-0.01704,0.15937,-0.00537,-0.02762,0.25574,-0.02029,-0.04871,0.28469,-0.02674,0,0,0,-0.08226,0.07107,0.07664,0.00119,0.11189,0.07575,0.03692,0.10374,0.08696,-0.17394,0.09326,0.02376,-0.04444,0.136,0.05306,0.13491,0.17126,0.03679,0.18959,0.17262,0.04435,-0.14716,0.05505,-0.03484,0.08834,0.15013,0.00114,0.25012,0.28345,-0.00597,0.30276,0.33184,-0.00456,-0.03014,0.0405,0.30864,0.3414,0.13,0.18777,0.20188,0.21334,0.42109,0.11879,0.33483,0.14421,0.20107,0.28517,-0.38838,-0.34252,-0.30451,-0.09411,-0.1769,-0.24785,-0.05727,0.37901,0.12614,0.21027,0.46335,0.06606]]};
  var tips = [4, 8, 12, 16, 20];
  var chains = [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]];
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function norm(a) { var d = Math.hypot.apply(null, a) || 1e-6; return a.map(function (v) { return v / d; }); }
  function clamp01(v) { return Math.max(0, Math.min(1, v)); }
  function angle(a, b, c) {
    var x = norm(sub(a, b)), y = norm(sub(c, b));
    return Math.acos(Math.max(-1, Math.min(1, dot(x, y)))) / Math.PI;
  }
  function flattened(lm) {
    var out = [];
    for (var i = 0; i < 21; i++) out.push(lm[i].x, lm[i].y, lm[i].z || 0);
    return out;
  }
  function orderedHands(result) {
    var landmarks = result && result.landmarks || [];
    var handedness = result && (result.handednesses || result.handedness) || [];
    var hands = landmarks.slice(0, 2).map(function (lm, i) {
      var category = handedness[i] && handedness[i][0] || {};
      var label = category.categoryName || category.displayName || '';
      return { lm: lm, label: /^(left|right)$/i.test(label) ? label.toLowerCase() : '', x: lm[0].x };
    }).filter(function (h) {
      return h.lm && h.lm.length === 21 && h.lm.every(function (p) {
        return p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z || 0);
      });
    });
    if (hands.length === 2) {
      if (hands[0].label && hands[1].label && hands[0].label !== hands[1].label)
        hands.sort(function (a, b) { return a.label === 'left' ? -1 : 1; });
      else hands.sort(function (a, b) { return a.x - b.x; });
    }
    return hands;
  }
  function packHands(hands) {
    if (!Array.isArray(hands) || hands.length < 1 || hands.length > 2) return null;
    var out = flattened(hands[0].lm);
    out.push.apply(out, hands[1] ? flattened(hands[1].lm) : Array(63).fill(0));
    out.push(1, hands.length === 2 ? 1 : 0);
    return out;
  }
  function upgradeLegacyFrame(raw) {
    if (!Array.isArray(raw) || raw.length !== 63 || !raw.every(Number.isFinite)) return null;
    return raw.concat(Array(63).fill(0), [1, 0]);
  }
  function singleFeatures(raw) {
    var P = function (i) { return raw.slice(i * 3, i * 3 + 3); };
    var wrist = P(0), mid = P(9), index = P(5), pinky = P(17);
    var scale = Math.hypot.apply(null, sub(mid, wrist)) || 1e-6;
    var ey = norm(sub(mid, wrist)), horizontal = sub(pinky, index);
    var projected = dot(horizontal, ey);
    horizontal = horizontal.map(function (v, i) { return v - projected * ey[i]; });
    var ex = norm(horizontal), ez = norm(cross(ex, ey));
    var coords = [];
    for (var i = 0; i < 21; i++) {
      var rel = sub(P(i), wrist).map(function (v) { return v / scale; });
      coords.push(dot(rel, ex), dot(rel, ey), dot(rel, ez));
    }
    var angles = [];
    chains.forEach(function (chain) {
      for (var j = 0; j < 2; j++) angles.push(angle(P(chain[j]), P(chain[j + 1]), P(chain[j + 2])));
    });
    var distances = [];
    for (var a = 0; a < tips.length; a++) for (var b = a + 1; b < tips.length; b++)
      distances.push(Math.hypot.apply(null, sub(P(tips[a]), P(tips[b]))) / scale);
    return coords.concat(angles, distances); // 83 features
  }
  function buildModelInput(rawSeq) {
    var base = rawSeq.map(function (raw) {
      if (!Array.isArray(raw) || raw.length !== RAW_LEN || raw[126] !== 1 || ![0, 1].includes(raw[127]))
        throw new Error('FingerSpeak requires dual-hand landmark samples');
      var first = singleFeatures(raw.slice(0, 63));
      var second = raw[127] ? singleFeatures(raw.slice(63, 126)) : Array(83).fill(0);
      var relation = [1, raw[127], 0, 0, 0];
      if (raw[127]) {
        var a = raw.slice(0, 3), b = raw.slice(63, 66);
        var scaleA = Math.hypot.apply(null, sub(raw.slice(27, 30), a));
        var scaleB = Math.hypot.apply(null, sub(raw.slice(90, 93), b));
        var scale = Math.max(1e-6, (scaleA + scaleB) / 2);
        relation[2] = (b[0] - a[0]) / scale;
        relation[3] = (b[1] - a[1]) / scale;
        relation[4] = Math.hypot(relation[2], relation[3]);
      }
      return first.concat(second, relation); // 171
    });
    return base.map(function (frame, i) {
      var prev = i ? base[i - 1] : frame, velocity = [];
      [0, 83].forEach(function (offset) {
        tips.forEach(function (tip) {
          var start = offset + tip * 3;
          for (var d = 0; d < 3; d++) velocity.push(frame[start + d] - prev[start + d]);
        });
      });
      return frame.concat(velocity); // 201
    });
  }
  function fingerOpenness(lm) {
    var P = function (i) { return [lm[i].x, lm[i].y, lm[i].z || 0]; };
    return chains.map(function (chain) {
      var pip = angle(P(chain[0]), P(chain[1]), P(chain[2]));
      var dip = angle(P(chain[1]), P(chain[2]), P(chain[3]));
      return Math.round(100 * clamp01((Math.min(pip, dip) - 0.48) / 0.42));
    });
  }
  /**
   * The person's own open and closed levels.
   *
   * The fixed levels (POSE_OPEN for extended, POSE_CLOSED for closed) assume a
   * hand that straightens fully. A patient whose fingers do not straighten as
   * far never reaches them, so their open hand is never recognised as open. The
   * levels are taken from what this person's hand actually does - but only
   * when the observed range is wide enough to mean something, so a hand that
   * has only ever been seen closed keeps the fixed levels.
   */
  function opennessScale(history) {
    var fixed = { high: POSE_OPEN, low: POSE_CLOSED };
    var values = [];
    for (var i = 0; i < (history || []).length; i++)
      for (var j = 0; j < history[i].length; j++) values.push(history[i][j]);
    if (!values.length) return fixed;
    var max = Math.max.apply(null, values), min = Math.min.apply(null, values);
    // Only a hand that has been seen both open and closed gives a scale.
    if (max - min < 40) return fixed;
    // A hand that reaches the fixed level keeps the fixed levels, so nothing
    // changes for the person whose fingers straighten fully.
    if (max >= POSE_OPEN) return fixed;
    return { high: (POSE_OPEN / 100) * max, low: Math.max(0, (POSE_CLOSED / 100) * max), personal: true };
  }
  function classifyPoseRule(lm, scale) {
    if (!Array.isArray(lm) || lm.length !== 21) return { name: 'Unclear', openness: [0, 0, 0, 0, 0] };
    // Public-data validation (docs/validation, HandsDataset + MediaPipe RPS): a folded ring or
    // little finger reads 30-60 here, so the old closed limit of 30 left a quarter of clear poses
    // "Other hand pose". 80/60 kept the wrong-pose rate the same on held-out images. Three fingers
    // is either index-middle-ring or middle-ring-little, which people show about equally often.
    // A hand that has its own levels (opennessScale) is read against those instead.
    var openness = fingerOpenness(lm);
    var high = scale && Number.isFinite(scale.high) ? scale.high : POSE_OPEN;
    var low = scale && Number.isFinite(scale.low) ? scale.low : POSE_CLOSED;
    var states = openness.slice(1).map(function (v) {
      return v >= high ? 1 : v <= low ? 0 : -1;
    });
    var key = states.join('');
    var labels = { '1111': 'Open palm', '0000': 'Closed fingers', '1000': 'Index extended',
      '1100': 'Two fingers extended', '1110': 'Three fingers extended', '0111': 'Three fingers extended' };
    return { name: labels[key] || 'Other hand pose', openness: openness };
  }
  function poseProbabilities(lm) {
    var f = singleFeatures(flattened(lm)).concat(fingerOpenness(lm).map(function (v) { return v / 100; }));
    var n = POSE_MODEL.mean.length, z = f.map(function (v, i) { return (v - POSE_MODEL.mean[i]) / (POSE_MODEL.sd[i] || 1); });
    var a = POSE_MODEL.W.map(function (w) { return z.reduce(function (acc, v, i) { return acc + v * w[i]; }, w[n]); });
    var m = Math.max.apply(null, a), e = a.map(function (v) { return Math.exp(v - m); }), t = e.reduce(function (x, y) { return x + y; }, 0);
    return e.map(function (v) { return v / t; });
  }
  function classifyPose(lm, scale) {
    var rule = classifyPoseRule(lm, scale);
    if (rule.name === 'Unclear') return rule;
    var p = poseProbabilities(lm), best = p.indexOf(Math.max.apply(null, p));
    // Unsure, a hand unlike the training photos, or a hand read against its own levels (the
    // learned model only saw hands that straighten fully): the finger-openness rule answers.
    if ((scale && scale.personal) || !(p[best] >= POSE_MODEL.minP)) return { name: rule.name, openness: rule.openness, confidence: p[best] || 0 };
    return { name: POSE_MODEL.labels[best], openness: rule.openness, confidence: +p[best].toFixed(3) };
  }
  // A hand that is missed for a moment keeps its pose for this long. The
  // detection flickers, and a flicker used to delete the pose state, so the
  // patient had to hold the gesture again before it counted and the gesture
  // was lost. The kept pose is marked stale: it may be shown, but it is
  // never emitted as a proposal.
  var POSE_GRACE_MS = 400;
  function PoseTracker(holdMs) { this.holdMs = holdMs || 180; this.states = new Map(); this.graceMs = POSE_GRACE_MS; }
  PoseTracker.prototype.update = function (hands, t) {
    var seen = new Set(), self = this;
    var result = hands.map(function (hand, i) {
      var key = hand.id || hand.label || 'slot-' + i;
      var label = hand.label ? hand.label[0].toUpperCase() + hand.label.slice(1) : 'Hand ' + (i + 1);
      seen.add(key);
      var state = self.states.get(key);
      if (!state) state = { candidate: '', since: t, stable: 'Observing…', history: [] };
      // The person's own open and closed levels, from what this hand has
      // actually done.
      var scale = opennessScale(state.history);
      var pose = classifyPose(hand.lm, scale);
      if (state.candidate !== pose.name) state = { candidate: pose.name, since: t, stable: 'Observing…', history: state.history || [] };
      state.missingSince = null; state.stale = false;
      state.label = label; state.openness = pose.openness;
      state.history = (state.history || []).concat([pose.openness]);
      if (state.history.length > 120) state.history.shift();
      if (t - state.since >= self.holdMs) state.stable = pose.name;
      self.states.set(key, state);
      return { id: key, label: label, pose: state.stable, openness: pose.openness, stale: false };
    });
    // A hand that was missed for a moment keeps its pose. It is still shown,
    // so the patient sees their hand is being followed, but it is marked
    // stale so nothing treats it as a fresh reading.
    var missing = [];
    var keys = Array.from(this.states.keys());
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      if (seen.has(key)) continue;
      var state = this.states.get(key);
      if (state.missingSince === null || state.missingSince === undefined) state.missingSince = t;
      if (t - state.missingSince <= this.graceMs) {
        state.stale = true;
        missing.push({ id: key, label: state.label || key, pose: state.stable,
          openness: state.openness || [0, 0, 0, 0, 0], stale: true });
      } else {
        this.states.delete(key);
      }
    }
    for (var j = 0; j < missing.length; j++) result.push(missing[j]);
    return result;
  };

  function resampleSequence(frames, count, windowMs) {
    if (!Array.isArray(frames) || count < 2 || windowMs <= 0) return null;
    var width = frames[0] && frames[0].feat && frames[0].feat.length;
    if (width !== 63 && width !== RAW_LEN) return null;
    var valid = frames.filter(function (f) {
      return f && Number.isFinite(f.t) && Array.isArray(f.feat) && f.feat.length === width &&
        f.feat.every(Number.isFinite);
    });
    if (valid.length !== frames.length) return null;
    var minFrames = Math.max(6, Math.ceil(windowMs / 1000 * 12));
    if (valid.length < minFrames) return null;
    var end = valid[valid.length - 1].t, start = end - windowMs;
    valid = valid.filter(function (f) { return f.t >= start - 50; });
    if (valid.length < minFrames || valid[0].t > start + windowMs * 0.15) return null;
    for (var i = 1; i < valid.length; i++) {
      // A missing hand, stalled camera, or duplicate timestamp must not be
      // interpolated into a convincing-looking training/live gesture.
      if (valid[i].t <= valid[i - 1].t || valid[i].t - valid[i - 1].t > Math.max(180, windowMs * 0.2)) return null;
      if (width === RAW_LEN) {
        if (valid[i].feat[126] !== 1 || valid[i].feat[127] !== valid[0].feat[127]) return null;
        for (var slot = 0; slot < 1 + valid[0].feat[127]; slot++) {
          var off = slot * 63, a = valid[i - 1].feat, b = valid[i].feat;
          if (Math.hypot(a[off] - b[off], a[off + 1] - b[off + 1]) > 0.3) return null;
        }
      }
    }
    var output = [], cursor = 0;
    for (var k = 0; k < count; k++) {
      var target = start + k * windowMs / (count - 1);
      while (cursor + 1 < valid.length && valid[cursor + 1].t < target) cursor++;
      var lo = valid[cursor], hi = valid[Math.min(cursor + 1, valid.length - 1)];
      // Clamp short edge gaps; never extrapolate beyond observed landmarks.
      var alpha = hi.t > lo.t ? Math.max(0, Math.min(1, (target - lo.t) / (hi.t - lo.t))) : 0;
      output.push(lo.feat.map(function (value, j) { return value + (hi.feat[j] - value) * alpha; }));
    }
    return output;
  }

  function inDistribution(querySummary, prototypes, predictedIndex, multiplier) {
    if (!Array.isArray(querySummary) || !Array.isArray(prototypes) ||
        !Number.isInteger(predictedIndex) || predictedIndex < 0 || predictedIndex >= prototypes.length) return false;
    var entry = prototypes[predictedIndex];
    if (!entry || !Array.isArray(entry.centroid) || entry.centroid.length !== querySummary.length ||
        !Number.isFinite(entry.spread) || entry.spread <= 0) return false;
    var distanceSq = 0;
    for (var i = 0; i < querySummary.length; i++) {
      if (!Number.isFinite(querySummary[i]) || !Number.isFinite(entry.centroid[i])) return false;
      var delta = querySummary[i] - entry.centroid[i];
      distanceSq += delta * delta;
    }
    return Math.sqrt(distanceSq) <= entry.spread * (multiplier || 2.2);
  }

  /**
   * A similarity on the model's own scale.
   *
   * The distance-based classifiers - dynamic time warping against recorded
   * sequences, and the nearest prototype - produce a score on their own
   * scale: a warping distance of 2 and a prototype distance of 0.2 can mean
   * the same closeness, and the raw scores do not. Compared with one
   * cut-off, each of them therefore means something different, and neither
   * of them is a probability.
   *
   * Here the distance is turned into a similarity with the model's own
   * spread as the scale, so a distance equal to that spread is halfway, and
   * the scores can be compared with the same threshold as the softmax model.
   */
  function distanceSimilarity(distance, scale) {
    if (!Number.isFinite(distance)) return 0;
    var tau = Number.isFinite(scale) && scale > 0 ? scale : 1;
    return Math.exp(-Math.max(0, distance) / tau);
  }
  /** The middle of a list of numbers, for a scale. */
  function middle(values) {
    var usable = values.filter(function (v) { return Number.isFinite(v) && v > 0; });
    if (!usable.length) return 1;
    usable.sort(function (a, b) { return a - b; });
    return usable[Math.floor(usable.length / 2)];
  }
  return { RAW_LEN: RAW_LEN, FEATURE_LEN: FEATURE_LEN, orderedHands: orderedHands,
    packHands: packHands, upgradeLegacyFrame: upgradeLegacyFrame, buildModelInput: buildModelInput,
    classifyPose: classifyPose, classifyPoseRule: classifyPoseRule, poseProbabilities: poseProbabilities, fingerOpenness: fingerOpenness, singleFeatures: singleFeatures,
    opennessScale: opennessScale, PoseTracker: PoseTracker, POSE_OPEN: POSE_OPEN, POSE_CLOSED: POSE_CLOSED,
    resampleSequence: resampleSequence, inDistribution: inDistribution,
    distanceSimilarity: distanceSimilarity, middle: middle };
});

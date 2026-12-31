// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

/// Everything only adds light to the dark, so nothing has to be sorted and overlapping cells glow brighter. From close
/// by each light fills only what is still dark, so many of them come close to white but do not end in one white spot.
/// From close by every edge is calculated for the pixel it falls on: there is no distance from which it is blurred,
/// and inside a cell a finer pattern appears with every step closer.
/// Compiled on the phone: building the app then needs no separate Metal tools.
let brainShaders = """
#include <metal_stdlib>
using namespace metal;

struct Frame {
  float4x4 world; // for places seen from `origin`: tiny distances stay exact there
  float4 eye;     // place, brightness of everything
  float4 view;    // width, height, size of one unit at distance one, time
  float4 tone;    // brightness of the outline, nearness (1: the usual distance), unused, how much a cell fills the picture
  float4 origin;  // the middle of the picture, steps already taken into a cell
  float4 calm;    // how bright the light may be where most of it lies, size of the glow (1: from far away), 0: the whole brain in the picture, 1: close to it
};
struct Spot { float4 at [[position]]; float size [[point_size]]; float4 color; };
struct Thread { float4 at [[position]]; float4 color; float4 across [[center_no_perspective]]; };
struct Cell { float4 at [[position]]; float4 color [[flat]]; float4 disc [[flat]]; float4 look [[flat]]; };

// A light, and how much of what lies behind it gives way: nothing from far away.
static float4 shine(float3 light, constant Frame &f) { return float4(light, f.calm.z * clamp(max(light.x, max(light.y, light.z)), 0.f, 1.f)); }
static float bell(float x) { return exp(-x * x); }
// 1 inside, 0 outside, and one pixel between them.
static float edge(float inside) { return clamp(inside + .5f, 0.f, 1.f); }
static float chance(float2 p) { float3 q = fract(p.xyx * float3(.1031f, .1030f, .0973f)); q += dot(q, q.yzx + 33.33f); return fract((q.x + q.y) * q.z); }
// 0: the glow one knows. 1: so close that it opens up and shows what it is made of.
static float closer(float d) { return 1.f - smoothstep(.24f, .56f, d); }
// Deep inside only what one looks at stays bright.
static float fog(float d, constant Frame &f) { return mix(exp(-max(0.f, d - 1.3f * f.tone.y) * 1.5f), 1.f, f.tone.y) * (1.f - .98f * f.tone.w); }
// The way of a line on the screen, also where it runs past the camera.
static float2 heading(float4 at, float4 along, float2 size) {
  float2 way = (along.xy * at.w - at.xy * along.w) * size;
  float far = length(way);
  return far > 1e-12f ? way / far : float2(1.f, 0.f);
}

// The folded surface. Its edge shines, and slow waves of light wander over it.
vertex Spot outline(uint id [[vertex_id]], constant float4 *points [[buffer(0)]], constant Frame &f [[buffer(1)]]) {
  float4 a = points[id];
  float3 p = a.xyz, q = p - f.origin.xyz, v = f.eye.xyz - q;
  float d = length(v), facing = dot(normalize(p * float3(1.6f, 1.5f, 1.f)), v / d);
  float rim = pow(1.f - abs(facing), 2.2f), front = facing > 0.f ? 1.f : .35f;
  float wave = pow(.5f + .5f * sin(p.z * 3.2f + p.y * 2.1f - f.view.w * .55f), 6.f);
  float light = a.w * a.w * (front * .55f + rim * .95f + wave * .7f) * smoothstep(.18f, .7f, d) * exp(-max(0.f, d - 3.f) * .3f);
  Spot out;
  out.at = f.world * float4(q, 1.f);
  out.size = clamp(f.view.z * .0088f / d, 1.5f, f.view.z * .016f) * mix(.4f, 1.f, f.tone.y);
  out.color = float4(mix(float3(.44f, .54f, .74f), float3(.70f, .82f, 1.f), rim), light * f.eye.w * f.tone.x * (1.f - .98f * f.tone.w) * mix(1.f, f.calm.x, .6f) * mix(.55f, 1.f, f.calm.y));
  return out;
}

// Fine dust far around the brain. It passes by when the camera flies.
vertex Spot dust(uint id [[vertex_id]], constant float4 *points [[buffer(0)]], constant Frame &f [[buffer(1)]]) {
  float4 a = points[id];
  float time = f.view.w;
  float3 q = a.xyz + .05f * float3(sin(time * .21f + a.w * 40.f), cos(time * .17f + a.w * 70.f), sin(time * .13f + a.w * 90.f)) - f.origin.xyz;
  float d = length(f.eye.xyz - q), blur = smoothstep(.9f, .1f, d) * f.tone.y;
  Spot out;
  out.at = f.world * float4(q, 1.f);
  out.size = clamp(f.view.z * (.004f + .012f * blur) / d, 1.f, f.view.z * mix(.006f, .06f, f.tone.y));
  out.color = float4(.62f, .74f, .5f, (.2f + .25f * a.w) * smoothstep(.05f, .35f, d) * exp(-d * .3f) * (1.f - .75f * blur) * f.eye.w * (1.f - .98f * f.tone.w));
  return out;
}

fragment float4 spot(Spot in [[stage_in]], float2 place [[point_coord]], constant Frame &f [[buffer(1)]]) {
  float d = length(place - .5f) * 2.f;
  return shine(in.color.rgb * in.color.a * exp(-d * d * 3.2f) * (1.f - smoothstep(.8f, 1.f, d)), f);
}

// A glowing line on the screen. `wide` is its glow and `real` half its true width, both in pixels.
static Thread line(float4 at, float2 way, float side, float wide, float real, float close, float4 color, float2 size) {
  float reach = max(wide * 3.2f, close > 0.f ? real * 2.4f + 4.f : 0.f);
  at.xy += float2(-way.y, way.x) * side * reach / size * at.w;
  Thread out;
  out.at = at;
  // A shift by two is the whole picture, so half of it is what lies between the middle and the edge.
  out.across = float4(side * reach * .5f, reach * .5f, max(real, .6f), close);
  out.color = color;
  return out;
}

// One link: seven rows of numbers, drawn along a curve.
vertex Thread link(uint id [[vertex_id]], uint copy [[instance_id]], constant float4 *rows [[buffer(0)]], constant Frame &f [[buffer(1)]], constant uint *seen [[buffer(2)]], constant float &pieces [[buffer(3)]]) {
  uint number = seen[copy];
  constant float4 *r = rows + number * 7;
  float3 a = r[0].xyz - f.origin.xyz, b = r[2].xyz - f.origin.xyz, c = r[3].xyz - f.origin.xyz, e = r[1].xyz - f.origin.xyz;
  float t = float(id / 2) / pieces, side = float(id % 2) * 2.f - 1.f;
  // From close by it begins and ends at the skin of the cells.
  float first = closer(length(f.eye.xyz - a)) * min(.4f, r[6].x / max(3.f * length(b - a), .001f)), last = closer(length(f.eye.xyz - e)) * min(.4f, r[6].y / max(3.f * length(e - c), .001f));
  float s = mix(first, 1.f - last, t), u = 1.f - s;
  float3 p = u * u * u * a + 3.f * u * u * s * b + 3.f * u * s * s * c + s * s * s * e;
  float3 along3 = u * u * (b - a) + 2.f * u * s * (c - b) + s * s * (e - c);
  float strength = r[0].w, phase = r[1].w, start = r[2].w, forward = r[3].w, shown = r[4].w, traced = r[5].w, time = f.view.w;
  float4 at = f.world * float4(p, 1.f);
  float d = length(f.eye.xyz - p), close = closer(d);

  // The quiet traffic, and more of it on the links of a chosen cell.
  float run = fract(time * (.11f + .1f * fract(phase * 7.3f) + .22f * traced) + phase) * 2.6f - .3f;
  float along = forward > 0.f ? t : 1.f - t;
  float pulse = bell(((traced > .5f ? along : t) - run) / .045f);
  // A thought that has just started here.
  float gone = time - start, head = gone / .7f;
  float thought = gone >= 0.f && gone < 1.6f ? bell((along - head) / .09f) + .35f * exp(-gone * 2.2f) * step(along, head) : 0.f;

  // Where hundreds of links meet, each of them is quieter from close by.
  float crowd = mix(r[6].z, 1.f, smoothstep(0.f, .5f, length(p - a))) * mix(r[6].w, 1.f, smoothstep(0.f, .5f, length(p - e)));
  float light = (strength * (.18f + .036f * sin(time * .6f + phase * 20.f)) * (1.f + 1.6f * traced) + pulse * .75f * (.35f + strength)) * mix(1.f, crowd, close) + thought * 1.5f;
  float far = exp(-max(0.f, d - 1.5f) * .24f) * smoothstep(.1f * f.tone.y, .5f * f.tone.y, d) * fog(d, f);
  float wide = clamp(f.view.z * .0021f / d, 1.f, f.view.z * .0045f) * (1.f + (pulse * .9f + thought) * smoothstep(.2f, 1.2f, d));
  float real = f.view.z * (.0005f + .0007f * strength) / d;
  light *= mix(f.calm.x, 1.f, close);
  wide = mix(max(1.f, wide * f.calm.y), wide, close);
  light *= smoothstep(0.f, .001f + .6f * first, t) * smoothstep(0.f, .001f + .6f * last, 1.f - t);
  float3 color = mix(mix(r[4].xyz, r[5].xyz, t), float3(.90f, .95f, 1.f), clamp(pulse * .55f + thought * .6f, 0.f, .85f));
  return line(at, heading(at, f.world * float4(along3, 0.f), f.view.xy), side, wide, real, close, float4(color, light * far * shown * f.eye.w), f.view.xy);
}

// The fine arms of a cell, four rows each. They sway a little and end in nothing.
vertex Thread arm(uint id [[vertex_id]], uint copy [[instance_id]], constant float4 *rows [[buffer(0)]], constant Frame &f [[buffer(1)]], constant uint *seen [[buffer(2)]], constant float &pieces [[buffer(3)]]) {
  uint number = seen[copy];
  constant float4 *r = rows + number * 4;
  float t = float(id / 2) / pieces, side = float(id % 2) * 2.f - 1.f, phase = r[0].w, time = f.view.w;
  float opened = closer(length(f.eye.xyz - r[0].xyz + f.origin.xyz)), begin = r[1].w * opened;
  float3 p[2];
  for (int i = 0; i < 2; i++) {
    float s = mix(begin, 1.f, t + .04f * float(i));
    p[i] = r[0].xyz - f.origin.xyz + r[1].xyz * s + r[2].xyz * (sin(s * 3.1f + phase * 6.f) - sin(phase * 6.f)) * s
      + .004f * s * float3(sin(time * .7f + phase * 50.f), cos(time * .6f + phase * 30.f), 0.f);
  }
  float4 at = f.world * float4(p[0], 1.f);
  float d = length(f.eye.xyz - p[0]), rest = 1.f - t;
  float wide = clamp(f.view.z * .003f * (1.f - t * .8f) / d, 1.f, f.view.z * .006f);
  float real = f.view.z * r[2].w * (.10f * rest * rest * rest + .035f * rest + .006f) / d;
  float light = rest * rest * .55f * exp(-max(0.f, d - 1.4f) * .35f) * smoothstep(.08f * f.tone.y, .4f * f.tone.y, d) * fog(d, f) * mix(1.f, smoothstep(0.f, .2f, t), opened) * mix(f.calm.x, 1.f, closer(d));
  wide = mix(max(1.f, wide * f.calm.y), wide, closer(d));
  return line(at, heading(at, f.world * float4(p[1] - p[0], 0.f), f.view.xy), side, wide, real, closer(d), float4(r[3].xyz, light * r[3].w * f.eye.w), f.view.xy);
}

fragment float4 thread_light(Thread in [[stage_in]], constant Frame &f [[buffer(1)]]) {
  float x = abs(in.across.x), share = x / in.across.y, wide = in.across.z, close = in.across.w;
  float light = exp(-share * share * 3.5f);
  if (close > 0.f) {
    // From close by a thread is a tube in its own light: a bright skin, and finer and finer strands inside.
    float body = edge(wide - x), tube = smoothstep(3.f, 12.f, wide), skin = edge(1.f + wide * .05f - abs(x - wide * .95f));
    float level = max(0.f, log2(wide / 18.f)), step1 = floor(level), part = level - step1, strands = 0.f;
    for (int i = 0; i < 2; i++) {
      float many = exp2(step1 + float(i)) * 1.5f, one = in.across.x / wide * many;
      strands += edge(.7f - abs(fract(one) - .5f) * wide / many) * (i == 0 ? 1.f - part : part);
    }
    float sharp = body * mix(1.8f, .35f, tube) + tube * (skin * 1.5f + body * strands * .5f * smoothstep(12.f, 30.f, wide));
    light = mix(light, light * .45f + sharp, close);
  }
  return shine(in.color.rgb * in.color.a * light, f);
}

// One cell, three rows. It is a small star, and from close by the star opens up.
vertex Cell cell(uint id [[vertex_id]], uint copy [[instance_id]], constant float4 *rows [[buffer(0)]], constant Frame &f [[buffer(1)]], constant uint *seen [[buffer(2)]]) {
  uint number = seen[copy];
  constant float4 *r = rows + number * 3;
  float2 uv = float2(float(id % 2), float(id / 2)) * 2.f - 1.f;
  float3 q = r[0].xyz - f.origin.xyz;
  float d = length(f.eye.xyz - q), gone = f.view.w - r[2].x;
  float flash = gone >= 0.f ? exp(-gone * 2.4f) : 0.f, breath = .85f + .15f * sin(f.view.w * 1.1f + r[2].y * 30.f);
  float4 at = f.world * float4(q, 1.f);
  // Half of the square, in pixels. The glow grows more slowly than the distances, so the cells come apart.
  float reach = max(f.view.z * r[0].w * (1.f + .5f * flash + .35f * r[2].z) * 3.4f / d * mix(f.calm.y, 1.f, closer(d)), 5.f);
  Cell out;
  // The middle in pixels. The distance to it is taken from the pixel itself and stays exact however large the cell is.
  out.disc = float4((at.xy / max(at.w, 1e-6f) * float2(.5f, -.5f) + .5f) * f.view.xy, max(f.view.z * r[0].w / d, 1.6f), r[2].y);
  at.xy += uv * reach * 2.f / f.view.xy * at.w;
  out.at = at;
  out.look = float4(max(flash, r[2].z * .7f), closer(d), reach, f.origin.w * r[2].w);
  float others = mix(1.f, fog(d, f), 1.f - r[2].w);
  out.color = float4(r[1].xyz, r[1].w * breath * exp(-max(0.f, d - 1.6f) * .2f) * smoothstep(.04f * f.tone.y, .3f * f.tone.y, d) * others * f.eye.w * mix(f.calm.x, 1.f, max(closer(d), .6f * r[2].z)));
  return out;
}

// A net of walls, `room` pixels wide. In every room lies a grain or a small cell of its own. x: light, y: which room.
static float2 net(float2 pixels, float room, float seed) {
  float2 g = pixels / room + seed * 37.f, home = floor(g), in = g - home, best = float2(9.f), next = float2(9.f);
  float one = 0.f;
  for (int i = 0; i < 9; i++) {
    float2 step2 = float2(float(i % 3) - 1.f, float(i / 3) - 1.f), key = fract((home + step2) / 1024.f) * 1024.f;
    float2 way = step2 + .15f + .7f * float2(chance(key), chance(key + 57.3f)) - in;
    if (dot(way, way) < dot(best, best)) { next = best; best = way; one = chance(key + 11.7f); }
    else if (dot(way, way) < dot(next, next)) { next = way; }
  }
  float wall = dot(.5f * (best + next), normalize(next - best)) * room, away = length(best) * room;
  // The grains are small stars again.
  float small = room * (.03f + .07f * one), glow = exp(-away * away / (small * small * 6.f));
  return float2(edge(.5f + room * .003f - wall) * .30f + edge(small - away) * .9f + glow * .35f, one);
}

fragment float4 cell_light(Cell in [[stage_in]], constant Frame &f [[buffer(1)]]) {
  float2 pixels = in.at.xy - in.disc.xy;
  float wide = in.disc.z, seed = in.disc.w, flash = in.look.x, close = in.look.y, away = length(pixels), d = away / in.look.z;
  if (d > 1.f) return float4(0.f);
  float core = 1.f - smoothstep(.05f, .15f, d);
  float body = (1.f - smoothstep(.2f, .36f, d)) * (.16f + .5f * smoothstep(.12f, .34f, d));
  float halo = exp(-d * d * 6.5f) * (.34f + .9f * flash) * (1.f - smoothstep(.75f, 1.f, d));
  float3 star = mix(in.color.rgb, float3(1.f, .99f, .97f), core * .8f) * (core * .95f + halo + body * .7f);
  if (close > 0.f) {
    float turn = atan2(pixels.y, pixels.x);
    // A living outline, not a perfect circle.
    float skin = wide * (1.f + .035f * sin(3.f * turn + seed * 40.f) + .022f * sin(5.f * turn - seed * 70.f));
    float inside = edge(skin - away), thick = 1.1f + wide * .012f, share = clamp(away / skin, 0.f, 1.f), open = smoothstep(120.f, 700.f, wide);
    float corewide = wide * .34f, heart = edge(corewide - away);
    // The bright middle opens the closer one comes, and shows the net that lies in it.
    float middle = away / corewide, white = exp(-middle * middle * 2.f) * mix(1.15f, .38f, open) * (1.f - smoothstep(900.f, 5000.f, wide));
    float layers = edge(thick - abs(away - skin + thick)) + .35f * edge(thick * .5f - abs(away - skin * .955f)) + .6f * edge(thick * .8f - abs(away - corewide)) * open;
    float glow = layers * .9f + inside * (.10f + .28f * share * share * share * share + flash * .12f) + heart * .22f * (1.f - .5f * open) + halo * mix(1.f, .55f, inside) * mix(1.f, .5f, open);
    // The net gets finer with every step closer. Two or three steps are visible and fade into each other.
    float fine = smoothstep(26.f, 90.f, wide), hue = 0.f;
    if (fine > 0.f && inside > 0.f) {
      float level = max(0.f, log2(wide / 150.f)), step1 = floor(level), part = level - step1, room = wide / exp2(step1) * .42f;
      // Every size has its own pattern and keeps it, whatever the distance.
      float deep = step1 + in.look.w, own = seed + 1.f;
      float2 rough = net(pixels, room, own + fract(deep * .381f)), next = net(pixels, room * .5f, own + fract((deep + 1.f) * .381f)), small = net(pixels, room * .25f, own + fract((deep + 2.f) * .381f));
      float a = rough.x * (1.f - part), b = next.x * mix(.6f, 1.f, part), c = small.x * .6f * part, all = a + b + c;
      // Rooms differ a little in their colour.
      hue = fine * (a * rough.y + b * next.y + c * small.y) / max(all, .001f);
      glow += fine * inside * all * mix(.8f, 1.f, heart) ;
    }
    float3 color = mix(in.color.rgb, in.color.brg * 1.1f, hue * .35f);
    star = mix(star, color * glow + float3(1.f, .99f, .97f) * white, close);
  }
  return shine(star * in.color.a, f);
}
"""

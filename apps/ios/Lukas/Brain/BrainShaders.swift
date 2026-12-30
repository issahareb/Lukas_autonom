// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

/// Everything only adds light to the dark, so nothing has to be sorted and overlapping cells glow brighter.
/// Compiled on the phone: building the app then needs no separate Metal tools.
let brainShaders = """
#include <metal_stdlib>
using namespace metal;

struct Frame {
  float4x4 world;
  float4 eye;    // place, brightness of everything
  float4 view;   // width, height, size of one unit at distance one, time
  float4 tone;   // brightness of the outline
};
struct Spot { float4 at [[position]]; float size [[point_size]]; float4 color; };
struct Thread { float4 at [[position]]; float4 color; float side; };
struct Cell { float4 at [[position]]; float4 color; float2 uv; float2 look; };

static float bell(float x) { return exp(-x * x); }
static float2 heading(float4 a, float4 b, float2 size) {
  float2 way = (b.xy / max(b.w, .01f) - a.xy / max(a.w, .01f)) * size;
  return length(way) > .0001f ? normalize(way) : float2(1.f, 0.f);
}

// The folded surface. Its edge shines, and slow waves of light wander over it.
vertex Spot outline(uint id [[vertex_id]], constant float4 *points [[buffer(0)]], constant Frame &f [[buffer(1)]]) {
  float4 a = points[id];
  float3 p = a.xyz, v = f.eye.xyz - p;
  float d = length(v), facing = dot(normalize(p * float3(1.6f, 1.5f, 1.f)), v / d);
  float rim = pow(1.f - abs(facing), 2.2f), front = facing > 0.f ? 1.f : .35f;
  float wave = pow(.5f + .5f * sin(p.z * 3.2f + p.y * 2.1f - f.view.w * .55f), 6.f);
  float light = a.w * a.w * (front * .55f + rim * .95f + wave * .7f) * smoothstep(.18f, .7f, d) * exp(-max(0.f, d - 3.f) * .3f);
  Spot out;
  out.at = f.world * float4(p, 1.f);
  out.size = clamp(f.view.z * .0088f / d, 1.5f, f.view.z * .016f);
  out.color = float4(mix(float3(.44f, .54f, .74f), float3(.70f, .82f, 1.f), rim), light * f.eye.w * f.tone.x);
  return out;
}

// Fine dust far around the brain. It passes by when the camera flies.
vertex Spot dust(uint id [[vertex_id]], constant float4 *points [[buffer(0)]], constant Frame &f [[buffer(1)]]) {
  float4 a = points[id];
  float time = f.view.w;
  float3 p = a.xyz + .05f * float3(sin(time * .21f + a.w * 40.f), cos(time * .17f + a.w * 70.f), sin(time * .13f + a.w * 90.f));
  float d = length(f.eye.xyz - p), blur = smoothstep(.9f, .1f, d);
  Spot out;
  out.at = f.world * float4(p, 1.f);
  out.size = clamp(f.view.z * (.004f + .012f * blur) / d, 1.f, f.view.z * .06f);
  out.color = float4(.62f, .74f, .5f, (.2f + .25f * a.w) * smoothstep(.05f, .35f, d) * exp(-d * .3f) * (1.f - .75f * blur) * f.eye.w);
  return out;
}

fragment float4 spot(Spot in [[stage_in]], float2 place [[point_coord]]) {
  float d = length(place - .5f) * 2.f;
  return float4(in.color.rgb * in.color.a * exp(-d * d * 3.2f) * (1.f - smoothstep(.8f, 1.f, d)), 0.f);
}

// One link: six rows of numbers, drawn as a ribbon along a curve.
vertex Thread link(uint id [[vertex_id]], uint number [[instance_id]], constant float4 *rows [[buffer(0)]], constant Frame &f [[buffer(1)]]) {
  constant float4 *r = rows + number * 6;
  float t = float(id / 2) / 24.f, side = float(id % 2) * 2.f - 1.f;
  float3 p[3];
  float steps[3] = { t, min(1.f, t + .02f), max(0.f, t - .02f) };
  for (int i = 0; i < 3; i++) {
    float s = steps[i], u = 1.f - s;
    p[i] = u * u * u * r[0].xyz + 3.f * u * u * s * r[2].xyz + 3.f * u * s * s * r[3].xyz + s * s * s * r[1].xyz;
  }
  float strength = r[0].w, phase = r[1].w, start = r[2].w, forward = r[3].w, shown = r[4].w, traced = r[5].w, time = f.view.w;
  float4 at = f.world * float4(p[0], 1.f);
  float2 way = heading(f.world * float4(p[2], 1.f), f.world * float4(p[1], 1.f), f.view.xy);
  float d = length(f.eye.xyz - p[0]);

  // The quiet traffic, and more of it on the links of a chosen cell.
  float run = fract(time * (.11f + .1f * fract(phase * 7.3f) + .22f * traced) + phase) * 2.6f - .3f;
  float along = forward > 0.f ? t : 1.f - t;
  float pulse = bell(((traced > .5f ? along : t) - run) / .045f);
  // A thought that has just started here.
  float gone = time - start, head = gone / .7f;
  float thought = gone >= 0.f && gone < 1.6f ? bell((along - head) / .09f) + .35f * exp(-gone * 2.2f) * step(along, head) : 0.f;

  float light = strength * (.18f + .036f * sin(time * .6f + phase * 20.f)) * (1.f + 1.6f * traced) + pulse * .75f * (.35f + strength) + thought * 1.5f;
  float far = exp(-max(0.f, d - 1.5f) * .24f) * smoothstep(.1f, .5f, d);
  float wide = clamp(f.view.z * .0021f / d, 1.f, f.view.z * .0045f) * (1.f + (pulse * .9f + thought) * smoothstep(.2f, 1.2f, d));
  at.xy += float2(-way.y, way.x) * side * wide * 3.2f / f.view.xy * at.w;
  Thread out;
  out.at = at;
  out.side = side;
  out.color = float4(mix(mix(r[4].xyz, r[5].xyz, t), float3(.90f, .95f, 1.f), clamp(pulse * .55f + thought * .6f, 0.f, .85f)), light * far * shown * f.eye.w);
  return out;
}

// The fine arms of a cell, four rows each. They sway a little and end in nothing.
vertex Thread arm(uint id [[vertex_id]], uint number [[instance_id]], constant float4 *rows [[buffer(0)]], constant Frame &f [[buffer(1)]]) {
  constant float4 *r = rows + number * 4;
  float t = float(id / 2) / 10.f, side = float(id % 2) * 2.f - 1.f, phase = r[0].w, time = f.view.w;
  float3 p[2];
  for (int i = 0; i < 2; i++) {
    float s = t + .08f * float(i);
    p[i] = r[0].xyz + r[1].xyz * s + r[2].xyz * (sin(s * 3.1f + phase * 6.f) - sin(phase * 6.f)) * s
      + .004f * s * float3(sin(time * .7f + phase * 50.f), cos(time * .6f + phase * 30.f), 0.f);
  }
  float4 at = f.world * float4(p[0], 1.f);
  float2 way = heading(at, f.world * float4(p[1], 1.f), f.view.xy);
  float d = length(f.eye.xyz - p[0]);
  float wide = clamp(f.view.z * .003f * (1.f - t * .8f) / d, 1.f, f.view.z * .006f);
  at.xy += float2(-way.y, way.x) * side * wide * 3.2f / f.view.xy * at.w;
  Thread out;
  out.at = at;
  out.side = side;
  out.color = float4(r[3].xyz, (1.f - t) * (1.f - t) * .55f * exp(-max(0.f, d - 1.4f) * .35f) * smoothstep(.08f, .4f, d) * r[3].w * f.eye.w);
  return out;
}

fragment float4 thread_light(Thread in [[stage_in]]) {
  return float4(in.color.rgb * in.color.a * exp(-in.side * in.side * 3.5f), 0.f);
}

// One cell, three rows. Close to the camera it becomes large and soft, like out of focus.
vertex Cell cell(uint id [[vertex_id]], uint number [[instance_id]], constant float4 *rows [[buffer(0)]], constant Frame &f [[buffer(1)]]) {
  constant float4 *r = rows + number * 3;
  float2 uv = float2(float(id % 2), float(id / 2)) * 2.f - 1.f;
  float d = length(f.eye.xyz - r[0].xyz), gone = f.view.w - r[2].x;
  float flash = gone >= 0.f ? exp(-gone * 2.4f) : 0.f, breath = .85f + .15f * sin(f.view.w * 1.1f + r[2].y * 30.f), blur = smoothstep(.55f, .12f, d);
  float4 at = f.world * float4(r[0].xyz, 1.f);
  at.xy += uv * max(f.view.z * r[0].w * (1.f + .5f * flash + blur * .6f + .35f * r[2].z) * 3.4f / d, 5.f) * 2.f / f.view.xy * at.w;
  Cell out;
  out.at = at;
  out.uv = uv;
  out.look = float2(max(flash, r[2].z * .7f), blur);
  out.color = float4(r[1].xyz, r[1].w * breath * exp(-max(0.f, d - 1.6f) * .2f) * smoothstep(.04f, .3f, d) * (1.f - .55f * blur) * f.eye.w);
  return out;
}

fragment float4 cell_light(Cell in [[stage_in]]) {
  float d = length(in.uv), flash = in.look.x, blur = in.look.y;
  if (d > 1.f) discard_fragment();
  float core = 1.f - smoothstep(mix(.05f, .04f, blur), mix(.15f, .42f, blur), d);
  float body = (1.f - smoothstep(.2f, .36f, d)) * (.16f + .5f * smoothstep(.12f, .34f, d)) * (1.f - blur);
  float halo = exp(-d * d * 6.5f) * (.34f + .9f * flash) * (1.f - smoothstep(.75f, 1.f, d));
  return float4(mix(in.color.rgb, float3(1.f, .99f, .97f), core * .8f) * (core * .95f + halo + body * .7f) * in.color.a, 0.f);
}
"""

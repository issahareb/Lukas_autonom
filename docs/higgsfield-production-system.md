# Lukas Higgsfield Production System

> Example name: “Anna” in this document stands for the person who runs Lukas.

> Operational template for consistent AI videos. Fill in first, then generate. Creative planning and technically executable export remain separate.

## 0. Project status

| Field | Value |
|---|---|
| Project ID | `HF-YYYYMMDD-001` |
| Working title | |
| Owner | Anna |
| Producers | Lukas |
| Version | `v0.1` |
| Target platform | TikTok / Reels / Shorts / YouTube / others |
| Target format | `9:16` / `16:9` / `1:1` |
| Target duration | |
| Current phase | Brief / Assets / Pilot / Production / Picture Lock / Finish |
| Released budget | |
| Deadline | |

### Hard Project Gates

- [ ] **G0 Brief Lock:** Goal, audience, format, duration and success criterion are clear.
- [ ] **G1 Capability Lock:** Models, input roles, limits and parameters have been currently tested from the model catalogue.
- [ ] **G2 Asset Lock:** All required figures, locations and key objects have shared references.
- [ ] **G3 Pilot Lock:** The smallest difficult scene pilot fulfills figure and space consistency.
- [ ] **G4 Shot Lock:** Shotlist, Spatial Maps and Dialogue are frozen.
- [ ] **G5 Picture Lock:** Cut and shot selection no longer change.
- [ ] **G6 Delivery Lock:** Image, Voice, Ambience, SFX, Rights and Exports are reviewed.

**Rule:** No later gate compensates for a failed earlier gate.

---

## 1. st Creative Letter

| Mandatory field | Entry |
|---|---|
| One-Sentence Idea | |
| Spectator Promise | |
| Target group | |
| Platform and context of use | |
| Desired action after the video | |
| Genre | |
| Tonality | |
| Visual world | |
| Main conflict | |
| Initial state | |
| Final state | |
| Must contain: | |
| May never appear | |
| Measurable success criterion | |

### Story beats

| Beat | Time window | Visible event | Information gains | Emotional shift |
|---|---:|---|---|---|
| Hook | | | | |
| Setup | | | | |
| Escalation | | | | |
| Turning | | | | |
| Payoff | | | | |

---

## 2. Capability Snapshot

> Determine the current status of the associated model catalogue before each production. Don't invent parameters from memory. This snapshot is documentation; only the validated export from Section 8 is transferred to the tool.

| Task | MODEL ID | Stand/Datum | Allowed input roles | Side ratios | Duration | Supported parameters | Costs checked |
|---|---|---|---|---|---|---|---|
| Character/Asset Image | | | | | | | |
| Image Edit/POV Change | | | | | | | |
| Image-to-video | | | | | | | |
| Text-to-video | | | | | | | |
| Voice/Audio | | | | | | | |

### Capability gate G1

- [ ] Every MODEL ID used exists currently.
- [ ] Each reference is assigned to a permitted input role.
- [ ] Aspect ratio and duration are supported by the model.
- [ ] Parameter values are from the current model catalogue.
- [ ] Costs were checked before expensive pilots.
- [ ] Uncertainties are marked; there are no run fields.

---

## 3. Asset Bible

### 3.1 Figure card

| Field | Entry |
|---|---|
| CHARACTER ID | `CHAR-001` |
| Name of the name | |
| Dramatic function | |
| Age effect | |
| Body structure/silhouette | |
| Face: unchangeable features | |
| Hair | |
| Clothing and materials | |
| Recurrent props | |
| Movement pattern | |
| Neutral expression | |
| Prohibited derogations | |
| Hero reference ID | |
| Turnaround-/Profil-Referenzen | |
| Expression references | |
| Soul-/Identity-ID, if any | |

**Named Locks — only valid with visible proof:**

| Lock name | Visible frame proof | Failed-take criterion |
|---|---|---|
| Face | | |
| Silhouette | | |
| Hair | | |
| Costume | | |
| Propion | | |

### 3.2 Location card

| Field | Entry |
|---|---|
| LOCATION ID | `LOC-001` |
| Name of the name | |
| Geometry | |
| Materials | |
| Light sources | |
| Atmosphere/weather | |
| Fixed landmarks | |
| Receipts/Exits | |
| Prohibited changes | |
| Master-Plate ID | |

**Control location references:** Geometry, material, light and atmosphere. **Location references do not control:** the framing of the current shot.

### 3.3 Prop card

| Field | Entry |
|---|---|
| PROP ID | `PROP-001` |
| Name of the name | |
| Dimensional performance | |
| Material/Farbe | |
| Besitz/Handzuordnung | |
| Initial state | |
| Changes in state | |
| Reference ID | |
| Failed-take criterion | |

### 3.4 Audio card

| Field | Entry |
|---|---|
| AUDIO ID ID | `AUD-001` |
| Type of type | Voice / Room Tone / SFX / Motion Reference |
| Sprecher/Quelle | |
| Text and content | |
| Debate | |
| Emotion/Subtext | |
| Timing | |
| Nutzungsrecht/Quelle | |

### Asset lock G2

- [ ] Every central figure has hero, profile and full body proof.
- [ ] Every recurring place has a master plate and visible landmarks.
- [ ] Key props have condition and hand assignment.
- [ ] Each Named Lock has a visible proof and a failed-take criterion.
- [ ] No reference ID points to a mere filename without a findable asset.

---

## 4. Scene map and spatial map

### 4.1 Scene Head

| Field | Entry |
|---|---|
| SCENE ID ID | `SC-001` |
| Location | `LOC-___` |
| Time of day | |
| Story objective | |
| Conflict | |
| Entry state | |
| Exit state | |
| 180° line | |
| Allowed camera side | |
| Continuity Objects | |

### 4.2 Versioned Spatial Map

> Within a shared scene version, this block is transferred word-by-word to each shot, creating `MAP v2`, documenting the reason and forcing a re-check; it is never silently changed in single shots.

```text
SPATIAL MAP — SC-___ / MAP v1
CAMERA SIDE:
180-DEGREE LINE:
LANDMARK A:
LANDMARK B:
LANDMARK C:
CHAR-___ POSITION: anchored to [visible landmark], facing [visible target]
CHAR-___ POSITION: anchored to [visible landmark], facing [visible target]
PROP-___ POSITION: anchored to [visible landmark/object]
ENTRY/EXIT PATHS:
FORBIDDEN GEOGRAPHY CHANGES:
```

**Rule:**Bind positions to visible landmarks, not to metre specifications or unclear relative terms such as “left” without reference system.

### 4.3 Master Wide

Each scene begins with about a second of master-wide:

- Geography and complete blocking are already visible.
- No action and no dialogue in this first second.
- The shot serves as a generated anchor artifact and reference for subsequent shots.
- Deviations from the Spatial Map are a failed take.

| Master-Wide Field | Entry |
|---|---|
| SHOT ID | `SC-001-SH-000` |
| Startbild/Plate | |
| All visible figures | |
| All visible landmarks | |
| FOV | |
| Generation ID | |
| Approval | Passport/fail |

---

## 5. th Shot List

| SHOT ID | Scene | Function | Image size/FOV | Duration | Starting state | Final state | Dialog/SFX | References | Model | Status |
|---|---|---|---:|---:|---|---|---|---|---|---|
| `SC-001-SH-000` | 001 | Master wide | | 1 s+ | | | No dialogue | | | |

### FOV ladder

`180° / 135° / 107° / 84° / 63° / 47° / 29° / 18° / 12° / 8°`

- **Native Zone:** 29°–84°; solve there first.
- Use extreme FOVs only if image content, distance, perspective and observation patterns match.
- FOV describes the desired image effect, not automatically exporting a numerical parameter supported by the model, only as an API parameter if the capability snapshot confirms this.

---

## 6. th Shot Card

| Mandatory field | Entry |
|---|---|
| SHOT ID | |
| Purpose in section | |
| MODEL ID | |
| MODEL SNAPSHOT DATE | |
| INPUT ROLE MAPPING | |
| ALLOWED PARAMETERS | |
| Dauer/Format | |
| Start-frame ID | |
| Final state | |
| Spatial Map Version | |
| Continuity from the previous shot | |
| Continuity to the next shot | |
| The most expensive risk of error | |
| Failed-take criteria | |

### Acting card

| Field | Entry |
|---|---|
| Objective of the Figure | |
| Danger | |
| Unspoken inner line | |
| Concrete focus | |
| Muscle movement and body tension | |
| Hand and foot contact | |
| Mikrosakkaden/Blinks | |
| Microevent second 0–2 | |
| Microevent seconds 2–4 | |
| Microevent second 4–6 | |
| Prohibited overacting | |

---

## 7. Prompt skeleton — exact 15 Blocks

> Order and headings remain unchanged. Each reference tag appears exactly once and exclusively in `ACTIVE REFERENCES`. Unneeded content is marked as `NONE`, the block is not deleted.

```text
[1. SCENE CONTEXT]
SCENE ID:
SHOT ID:
STORY MOMENT:
SHOT PURPOSE:
CONTINUITY FROM/TO:

[2. ACTIVE REFERENCES]
IMAGE REFERENCES: [max 9; TAG → ASSET ID → PURPOSE]
VIDEO REFERENCES: [max 3; TAG → ASSET ID → PURPOSE]
AUDIO REFERENCES: [max 3; TAG → ASSET ID → PURPOSE]
Do not infer framing from location references.

[3. LOCATION MAP]
[PASTE THE APPROVED SPATIAL MAP VERSION WORD FOR WORD]

[4. FIRST FRAME AND SPATIAL BLOCKING]
VISIBLE SUBJECTS AT FRAME 0:
LANDMARK-ANCHORED POSITIONS:
BODY ORIENTATION:
HAND/FOOT/PROP CONTACTS:
OCCLUSIONS:
FOR MASTER-WIDE ONLY: Hold approximately one second with completed blocking, no action, no dialogue.

[5. FORMAT MODE]
ASPECT RATIO:
DURATION:
OUTPUT MODE:

[6. OPTICS]
TARGET FOV FROM LADDER:
SUBJECT DISTANCE EFFECT:
DEPTH OF FIELD:
DISTORTION BEHAVIOR:

[7. CAMERA]
HEIGHT:
ANGLE:
MOVEMENT:
MOVEMENT MOTIVATION:
180-DEGREE-LINE COMPLIANCE:

[8. ACTION TIMING]
0.0–1.0 s:
1.0–2.0 s:
2.0–4.0 s:
4.0–END:
END FRAME:

[9. PHYSICS]
WEIGHT AND INERTIA:
FOOT/HAND CONTACT:
CLOTH/HAIR/OBJECT RESPONSE:
COLLISION OR FORCE PATH:

[10. LIGHTING]
KEY SOURCE:
FILL/NEGATIVE FILL:
PRACTICALS:
EXPOSURE PRIORITY:
CONTINUITY REQUIREMENTS:

[11. AUDIO]
DIALOGUE:
VOICE/SPEAKER:
ROOM TONE:
SFX EVENTS AND TIMING:
SFX only. No music.

[12. CHARACTER ACTING]
GOAL:
OBSTACLE:
UNSPOKEN INNER LINE:
CONCRETE EYE TARGET:
MUSCLE PHYSICS:
MICROSACCADES/BLINKS:
VISIBLE MICRO-EVENT EVERY 1–2 SECONDS:

[13. STYLE]
VISUAL LANGUAGE:
TEXTURE:
COLOR INTENT:
GENRE-SPECIFIC BEHAVIOR:

[14. QUALITY]
IDENTITY LOCKS:
GEOMETRY LOCKS:
TEMPORAL COHERENCE:
FAILED-TAKE CHECKS:

[15. POSITIVE CONSTRAINTS]
State desired visible outcomes positively and concretely.
Keep identities, wardrobe, geography, handedness and prop state continuous.
```

### Prompt-Lint before export

- [ ] Exactly 15 blocks, correct order.
- [ ] Each reference day exactly once and only in `ACTIVE REFERENCES` .
- [ ] Maximum 9 picture, 3 video and 3 audio references.
- [ ] Spatial Map matches the released version word for word.
- [ ] Model, roles and parameters are consistent with the current Capability Snapshot.
- [ ] Start and end states are visibly testable.
- [ ] Acting is physically described, not just with emotion adjectives.
- [ ] `SFX only. No music.` is included.

---

## 8. Technically executable export

> This section is created from the shared shot card, and it can only contain fields that the selected tool actually accepts, and creative terms from the prompt skeleton are not arbitrarily re-interpreted to API parameters.

```yaml
shot_id: SC-001-SH-001
model: VERIFIED_MODEL_ID
prompt: |
  [FULL 15-BLOCK PROMPT]
medias:
  - role: VERIFIED_ROLE
    value: CONFIRMED_MEDIA_ID
aspect_ratio: VERIFIED_VALUE
duration: VERIFIED_VALUE
# Use only additional parameters present in the current capability snapshot.
```

### Preflight gate per shot

- [ ] All `value` entries are confirmed media IDs or allowed job IDs, not local paths.
- [ ] Any `role` is allowed for this MODEL ID.
- [ ] Prompt, duration, format and reference number are within the limits.
- [ ] Cost check performed if the shot is expensive or experimental.
- [ ] Exactly one controlled experiment is named.
- [ ] Failed-take criteria are fixed before generation.

---

## 9. th pilot before full production

Choose the smallest sequence that contains:

1. two recurring figures,
2. an Blickrichtungs-/Reverse-Angle-Wechsel,
3. a key prop with hand contact,
4. a transition from the master wide to at least two narrow shots,
5. the most difficult relevant physics or language.

### Pilot gates G3

| Test | Measurement method | Go | No-go |
|---|---|---|---|
| Figure consistency | Check 10 Blind Mixed Frames Against Named Locks | pass at least 9/10; no critical breach of identity | below 9/10 or a critical break |
| Spatial connectivity | Master Wide + View two follow-up shots without prompt text | Figures, axes of sight, Ein-/Ausgänge and prop location clearly connectable | Viewers must guess geography or explain contradiction |
| FOV readability | Compare three motifs in Native Zone | desired parameter/perspective effect clearly distinguishable | FOV indication does not produce a robust effect |
| Input feasibility | Validate export without manual repair | All Rollen/Parameter accepted | Operator must guess roles or parameters |
| Reproducibility | Shared shot from log varies again | Targeted one-line change visible, locks remain | Multiple unintended axes change |

**With No-Go:** Not to generate in bulk. Fix asset, mapping, shot design or model selection and repeat pilot.

---

## 10. th iteration log

> Change one prompt line or one technical variable each iteration, no multiple changes that obscure the cause.

| Version | Generation ID | Modified Zeile/Variable | Hypothesis | Results | Locks existed | Verdict | Next step |
|---|---|---|---|---|---|---|---|
| v001 | | Baseline | | | | Keep/Reject | |

### Abortion rule

After 15-20 failed attempts, do not continue to formulate on the same shot. Select a structural change and document it as a new shot version:

- Shot split,
- Remove or simplify action,
- change angles,
- Solving physics differently,
- Change reference or model.

---

## 11. Edit and finish

### Parallel to generating

- [ ] Every released take is immediately put in the timeline.
- [ ] Cutting function is checked against the shot list.
- [ ] Clip start and end are usually trimmed by about 0.5 seconds.
- [ ] Missing inserts, reactions and transitions are made visible early.
- [ ] Ambience continuity is planned as its own track.

### Picture Lock G5

- [ ] Every shot has a unique narrative function.
- [ ] Axis, direction of movement and geography cut clean.
- [ ] No visible identity, costume, proprietary or handedness breaks.
- [ ] Rhythm works as a crutch without music.
- [ ] Start-/Endframes does not generate unnecessary generation residues.

### Finish order

1. Retouching or targeted regeneration after Picture Lock.
2. Color and exposure matching.
3. Voice cleanup and dialogue continuity.
4. Continuous Ambience.
5. Precise sound design and SFX.
6. Music only as a separate post-production decision; generation prompts remain `SFX only. No music.`
7. Platform export and technical visual inspection.

### Delivery QC G6

| Area | Passport criterion | Results |
|---|---|---|
| Storyline | Understandable without explanation | |
| Figures | Named Locks existed in all frames used | |
| Space | No conflicting Geografie/Blickachse | |
| Props | Condition, hand and position continuously | |
| Movement | Weight, contact and collision credibly | |
| Image | No disturbing flicker, warping or detail drift | |
| Language | Speaker, lip action, timing and comprehensibility acceptable | |
| Tone | Ambience continuous; SFX synchronous; no unintentional music | |
| Export | Format, resolution, framerate, duration and loudness checked | |
| Demonstration | Final file, project version, used generation IDs and rights sources archived | |

---

## 12. Final report

| Field | Entry |
|---|---|
| Final version | |
| Finaldatei/URL | |
| Released on | |
| Actual generation costs | |
| Number of generations | |
| Largest error lever | |
| Reusable assets | |
| Not repeated | |
| Next system improvement proposal | |

# Composition descriptor

A composition builds one multi-fx OWL patch from simpler fx, called boxes, connected in series between the
audio inputs and outputs of the patch. The descriptor is a JSON document that holds everything a composition
compiler needs besides the box sources. It refers to no library database, id or service: boxes are named only
by the `id` the descriptor gives them.

All boxes share the frame's block size and sample rate.

`src/validate.js` validates a descriptor:

```js
const { validate } = require('./src/validate');
const errors = validate(JSON.parse(text)); // [] when valid, otherwise a list of messages
```

The [composition compiler](compiler.md) builds a patch from a descriptor.

Run the tests with `npm test` in `composition/`. Valid and invalid examples are in `test/examples/`.

## Structure

```json
{
  "version": 1,
  "frame": { "inputs": 2, "outputs": 2, "blockSize": 64, "sampleRate": 48000,
             "controls": [{ "id": "A", "name": "Knob A" }] },
  "chain": [ { "id": "comp", "language": "cpp", "inputs": 2, "outputs": 2, "inPlace": true,
               "parameters": [{ "name": "threshold", "min": -60, "max": 0, "default": -20, "unit": "dB" }] } ],
  "assignments": [ { "control": "A",
                     "targets": [{ "box": "comp", "parameter": "threshold", "scale": 60, "offset": -60 }] } ]
}
```

Unknown fields are errors at every level. Identifiers (`id`, `name`) start with a letter or `_` and then use
letters, digits, `_` or `-`.

### Top level

| Field | Type | Notes |
|---|---|---|
| `version` | number | Must be `1`. |
| `frame` | object | The patch the chain sits in. |
| `chain` | array | One or more boxes, in signal order. |
| `assignments` | array | Optional. Hardware control assignments. |

### `frame`

| Field | Type | Notes |
|---|---|---|
| `inputs` | integer, 1 or more | Audio input channels. Any count, not fixed to stereo. |
| `outputs` | integer, 1 or more | Audio output channels. |
| `blockSize` | integer, 1 or more | Samples per block, shared by every box. |
| `sampleRate` | number, above 0 | Hz, shared by every box. |
| `controls` | array | Hardware controls the patch has (may be empty). Each is `{ "id": identifier, "name": string (optional) }`. Ids are unique. |

### `chain[]` (a box)

| Field | Type | Notes |
|---|---|---|
| `id` | identifier | Unique in the chain. |
| `language` | string | One of `cpp`, `faust`, `pd`, `pdlang`, `gen`, `soul`. The compiler builds `cpp` and `faust` boxes. |
| `inputs` | integer, 1 or more | Audio input channels. |
| `outputs` | integer, 1 or more | Audio output channels. |
| `inPlace` | boolean | Whether the box can process its input buffer in place (its output may overwrite its input). |
| `parameters` | array | May be empty. |

Each parameter is:

| Field | Type | Notes |
|---|---|---|
| `name` | identifier | Unique within the box. |
| `min`, `max` | number | `min` must be less than `max`. |
| `default` | number | Within `min`..`max`. |
| `unit` | string | `""` for none, for example `"dB"`, `"Hz"`, `"s"`. |

### Channel counts along the chain

- The first box's `inputs` equal `frame.inputs`.
- Each box's `inputs` equal the `outputs` of the box before it.
- The last box's `outputs` equal `frame.outputs`.

A box may change the channel count (for example mono in, stereo out) as long as these hold.

### `assignments[]`

An assignment connects one hardware control to one or more box parameters.

| Field | Type | Notes |
|---|---|---|
| `control` | string | An `id` from `frame.controls`. A control appears in at most one assignment. |
| `targets` | array | One or more targets. |

Each target is:

| Field | Type | Notes |
|---|---|---|
| `box` | string | A box `id` in the chain. |
| `parameter` | string | A parameter `name` of that box. |
| `scale` | number | Multiplier applied to the control value. |
| `offset` | number | Added after scaling. |

The control value is normalised to 0..1, and the parameter value is `control * scale + offset`. Each target has
its own scale and offset, so one control can drive several parameters over different ranges. Clamping the
result to the parameter's range is the compiler's concern; the validator does not check it.

## Errors

Each error is a string that starts with the path of the offending field (`chain[1].inputs`,
`assignments[0].targets[0].parameter`) and says what is wrong. The validator reports every problem it finds,
not only the first. It checks:

- missing, mistyped or unknown fields;
- channel counts that do not match between the frame and the first or last box, or between neighbouring boxes;
- duplicate box ids, duplicate parameter names in a box, duplicate hardware control ids;
- empty parameter ranges and defaults outside the range;
- assignments to an unknown hardware control, unknown box or unknown parameter, and a control assigned twice.

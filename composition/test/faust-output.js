'use strict';
// A small stand-in for what faust makes of a .dsp with OwlProgram's architecture file (FaustSource/owl.cpp):
// the structure the composition compiler depends on, without the 2000 lines of inlined Faust headers. The
// real output is checked by the container builds (ci/full.d/78-composition-build.sh).

// widgets: [{ label, owl }]: a slider with the OWL declaration `owl` (none: no declaration)
function faustOutput(base, { inputs = 2, outputs = 2, widgets = [], options = '', owl = '' } = {}) {
  const dsp = `${base}FaustDsp`;
  const ui = widgets.map((w, i) => (w.owl ? `\t\tui_interface->declare(&fHslider${i}, "OWL", "${w.owl}");\n` : '') +
    `\t\tui_interface->addHorizontalSlider("${w.label}", &fHslider${i}, FAUSTFLOAT(0.5f), FAUSTFLOAT(0.0f), FAUSTFLOAT(1.0f), FAUSTFLOAT(0.01f));\n`).join('');
  return `#ifndef  __${dsp}_H__
#define  __${dsp}_H__
#ifndef __FaustPatch_h__
#define __FaustPatch_h__
#include "Patch.h"
#ifndef __FaustCommonInfrastructure__
#define __FaustCommonInfrastructure__
class OwlUI {};
#endif // __FaustCommonInfrastructure__
#include "faustmath.h"
class ${dsp} : public dsp {
\tvirtual void metadata(Meta* m) {
\t\tm->declare("filename", "${base}.dsp");
${options ? `\t\tm->declare("options", "${options}");\n` : ''}${owl ? `\t\tm->declare("owl", "${owl}");\n` : ''}\t}
\tvirtual int getNumInputs() {
\t\treturn ${inputs};
\t}
\tvirtual int getNumOutputs() {
\t\treturn ${outputs};
\t}
\tvirtual void buildUserInterface(UI* ui_interface) {
\t\tui_interface->openVerticalBox("${base}");
${ui}\t\tui_interface->closeBox();
\t}
};
    class FaustPatch : public Patch {
    ${dsp}* fDSP;
public:
    FaustPatch() {}
    ~FaustPatch() {}
};

extern "C" {
  int owl_pushbutton(int value) {
    return value;
  }
}

#endif // __FaustPatch_h__
#endif
`;
}

module.exports = { faustOutput };

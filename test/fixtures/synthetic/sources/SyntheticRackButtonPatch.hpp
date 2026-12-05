#ifndef __SyntheticRackButtonPatch_hpp__
#define __SyntheticRackButtonPatch_hpp__

// SYNTHETIC fixture (test/fixtures/synthetic): a patch with a button, compiled into builds/rack-button.min.js
// by make-builds.sh for the Rack page's checks (owl-gen-patches docs/rack-library.md D193). Not a live patch.
// The input passes through; a sine at A's pitch (110 to 880 Hz) is added, quiet, and loud while button A is
// held; the push gate out follows the button. A starts at 0.25 (185 Hz), not in the middle, so that the Rack page's
// check sees a library patch start at its build's own value (owl-gen-patches D207).
#include "OpenWareLibrary.h"

class SyntheticRackButtonPatch : public Patch {
  float phase = 0;
public:
  SyntheticRackButtonPatch(){
    registerParameter(PARAMETER_A, "Pitch");
    setParameterValue(PARAMETER_A, 0.25);
  }
  void processAudio(AudioBuffer &buffer){
    bool held = isButtonPressed(BUTTON_A);
    setButton(PUSHBUTTON, held ? 4095 : 0);
    float hz = 110 * exp2f(3 * getParameterValue(PARAMETER_A));
    float step = 2 * M_PI * hz / getSampleRate(), level = held ? 0.5f : 0.1f;
    FloatArray left = buffer.getSamples(LEFT_CHANNEL), right = buffer.getSamples(RIGHT_CHANNEL);
    for(size_t i = 0; i < buffer.getSize(); ++i){
      float s = level * sinf(phase);
      phase += step;
      if(phase > 2 * M_PI) phase -= 2 * M_PI;
      left[i] += s;
      right[i] += s;
    }
  }
};

#endif // __SyntheticRackButtonPatch_hpp__

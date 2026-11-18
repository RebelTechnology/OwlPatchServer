// SYNTHETIC test fixture, not a library patch. See test/fixtures/synthetic/README.md.
#ifndef __SyntheticGainPatch_hpp__
#define __SyntheticGainPatch_hpp__

#include "Patch.h"

class SyntheticGainPatch : public Patch {
public:
  SyntheticGainPatch(){
    registerParameter(PARAMETER_A, "Gain");
    registerParameter(PARAMETER_B, "Tone");
  }
  void processAudio(AudioBuffer &buffer){
    float gain = getParameterValue(PARAMETER_A);
    for(int ch = 0; ch < buffer.getChannels(); ++ch){
      FloatArray samples = buffer.getSamples(ch);
      samples.multiply(gain);
    }
  }
};

#endif // __SyntheticGainPatch_hpp__

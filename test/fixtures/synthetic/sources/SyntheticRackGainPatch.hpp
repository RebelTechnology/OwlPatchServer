#ifndef __SyntheticRackGainPatch_hpp__
#define __SyntheticRackGainPatch_hpp__

// SYNTHETIC fixture (test/fixtures/synthetic): a gain stage, compiled into builds/rack-gain.min.js by
// make-builds.sh for the Rack page's checks (owl-gen-patches docs/rack-library.md D193). Not a live patch.
#include "OpenWareLibrary.h"

class SyntheticRackGainPatch : public Patch {
public:
  SyntheticRackGainPatch(){
    registerParameter(PARAMETER_A, "Gain");
    setParameterValue(PARAMETER_A, 0.5);
  }
  void processAudio(AudioBuffer &buffer){
    float gain = getParameterValue(PARAMETER_A) * 2;
    for(size_t ch = 0; ch < getNumberOfChannels(); ++ch)
      buffer.getSamples(ch).multiply(gain);
  }
};

#endif // __SyntheticRackGainPatch_hpp__

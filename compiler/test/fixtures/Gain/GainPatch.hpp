#ifndef __GainPatch_hpp__
#define __GainPatch_hpp__

// A known-good OWL C++ patch for the compiler's gate check (ci/quick.d/70-compile-cpp.sh).
// Its own helper header checks that a second source file reaches the compile.
#include "OpenWareLibrary.h"
#include "GainCurve.h"

class GainPatch : public Patch {
public:
  GainPatch(){
    registerParameter(PARAMETER_A, "Gain");
    setParameterValue(PARAMETER_A, 0.5);
  }
  void processAudio(AudioBuffer &buffer){
    float gain = gainCurve(getParameterValue(PARAMETER_A));
    for(size_t ch=0; ch<getNumberOfChannels(); ++ch)
      buffer.getSamples(ch).multiply(gain);
  }
};

#endif // __GainPatch_hpp__

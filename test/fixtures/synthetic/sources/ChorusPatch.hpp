// SYNTHETIC test fixture, not a library patch. See test/fixtures/synthetic/README.md.
#ifndef __ChorusPatch_hpp__
#define __ChorusPatch_hpp__

#include "Patch.h"
#include "Chorus.h"

class ChorusPatch : public Patch {
  Chorus chorus;
public:
  ChorusPatch(){
    registerParameter(PARAMETER_A, "Rate");
    registerParameter(PARAMETER_B, "Depth");
  }
  void processAudio(AudioBuffer &buffer){
    chorus.process(buffer.getSamples(LEFT_CHANNEL), getParameterValue(PARAMETER_A), getParameterValue(PARAMETER_B));
  }
};

#endif // __ChorusPatch_hpp__

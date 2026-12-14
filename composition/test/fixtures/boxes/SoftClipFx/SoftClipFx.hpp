#ifndef __SoftClipFx_hpp__
#define __SoftClipFx_hpp__

#include "OpenWareLibrary.h"
#include "SoftClipCurve.h"

// Drives every channel into a soft clipper, in place.
class SoftClipFx : public Patch {
public:
  SoftClipFx(){
    registerParameter(PARAMETER_B, "drive");
  }
  void processAudio(AudioBuffer& audio){
    float drive = 1.0f + 8.0f*getParameterValue(PARAMETER_B);
    for(int ch=0; ch<audio.getChannels(); ++ch){
      float* samples = audio.getSamples(ch);
      for(int i=0; i<audio.getSize(); ++i)
        samples[i] = softClip(samples[i]*drive);
    }
  }
};

#endif // __SoftClipFx_hpp__

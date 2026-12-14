#ifndef __OnePoleFx_hpp__
#define __OnePoleFx_hpp__

#include "OpenWareLibrary.h"

// A one-pole low-pass filter per channel with a smoothed cutoff parameter, in place. It keeps state between blocks.
class OnePoleFx : public Patch {
  FloatParameter cutoff;
  float state[2];
public:
  OnePoleFx(){
    cutoff = getFloatParameter("cutoff", 0.0f, 1.0f, 1.0f, 0.9f);
    state[0] = state[1] = 0.0f;
  }
  void processAudio(AudioBuffer& audio){
    float a = 0.01f + 0.99f*cutoff.getValue();
    for(int ch=0; ch<audio.getChannels() && ch<2; ++ch){
      float* samples = audio.getSamples(ch);
      float y = state[ch];
      for(int i=0; i<audio.getSize(); ++i){
        y += a*(samples[i]-y);
        samples[i] = y;
      }
      state[ch] = y;
    }
  }
};

#endif // __OnePoleFx_hpp__

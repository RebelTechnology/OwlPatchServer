#ifndef __HugeFx_hpp__
#define __HugeFx_hpp__

#include "OpenWareLibrary.h"

// Holds more static data than any OWL platform has memory for, to see the build refuse it.
static float hugeTable[160000];

class HugeFx : public Patch {
public:
  void processAudio(AudioBuffer& audio){
    float* samples = audio.getSamples(0);
    for(int i=0; i<audio.getSize(); ++i){
      hugeTable[(i*977) % 160000] += samples[i];
      samples[i] = hugeTable[(i*131) % 160000];
    }
  }
};

#endif // __HugeFx_hpp__

#ifndef __ProbeFx_hpp__
#define __ProbeFx_hpp__

#include "OpenWareLibrary.h"

// Leaves the audio alone and records which buffer it was given, for tests.
struct ProbeRecord {
  AudioBuffer* buffer;
  float* samples[2];
  int calls;
};
static ProbeRecord probeRecord;

class ProbeFx : public Patch {
public:
  void processAudio(AudioBuffer& audio){
    probeRecord.buffer = &audio;
    for(int ch=0; ch<2; ++ch)
      probeRecord.samples[ch] = audio.getSamples(ch);
    ++probeRecord.calls;
  }
};

#endif // __ProbeFx_hpp__

/*
 * Host-side run of a generated composition (no hardware): the real OwlProgram Patch, PatchProcessor and
 * CompositePatch with the generated Composition.hpp, built natively by test/native.test.js.
 * One of TEST_EQUAL, TEST_PROBE and TEST_TWIN selects the check, each printing PASSED or what failed; so do
 * TEST_FAUST_MIXED, TEST_FAUST_PAIR and TEST_FAUST_TWIN, which are built from compositions with Faust boxes
 * (test/faust-native.js).
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>

#include "heap.h"
// define these before the malloc/free macros
void* pvPortMalloc(size_t size){ return malloc(size); }
void vPortFree(void* ptr){ free(ptr); }

#include "ProgramVector.h"
#include "Patch.h"
#include "PatchProcessor.h"
#include "message.h"
#include "main.h"
#include "Composition.hpp"

ProgramVector programVector;
static int16_t hardware[MAX_NUMBER_OF_PARAMETERS];
static int hardwareWrites = 0;
static int failures = 0;

#define CHECK(cond) do{ if(!(cond)){ printf("FAIL line %d: %s\n", __LINE__, #cond); ++failures; } }while(0)

static PatchProcessor globalProcessor;
PatchProcessor* getInitialisingPatchProcessor(){ return &globalProcessor; }

void doSetPatchParameter(uint8_t id, int16_t value){ ++hardwareWrites; hardware[id] = value; }
void doSetButton(uint8_t id, uint16_t value, uint16_t samples){ ++hardwareWrites; }
void doMidiSend(uint8_t port, uint8_t d0, uint8_t d1, uint8_t d2){ ++hardwareWrites; }
void error(int8_t code, const char* reason){ printf("error: %s\n", reason); exit(1); }
void assert_failed(const char* msg, const char* location, int line){ printf("assert: %s\n", msg); exit(1); }
void debugMessage(const char* msg){ printf("%s\n", msg); }

static const int BLOCKSIZE = 32;
static const int BLOCKS = 200;
static const int CHANNELS = 2;

/* a fixed input: a decaying sine, plus noise from a fixed generator */
static uint32_t seed = 12345;
static float noise(){
  seed = seed*1664525u + 1013904223u;
  return ((seed >> 8) & 0xffff)/32768.0f - 1.0f;
}
static void fillInput(AudioBuffer* buffer, int block){
  for(int ch=0; ch<CHANNELS; ++ch){
    float* samples = buffer->getSamples(ch);
    for(int i=0; i<BLOCKSIZE; ++i){
      float t = (block*BLOCKSIZE+i)/48000.0f;
      samples[i] = 0.6f*sinf(6.2831853f*(220.0f*(ch+1))*t) + 0.3f*noise();
    }
  }
}
/* the hardware parameters move from block to block, so a parameter read once would show */
static void moveHardware(int block){
  hardware[PARAMETER_A] = 400 + (block*37)%3600;
  hardware[PARAMETER_B] = 4000 - (block*53)%3800;
}
static void copyBuffer(AudioBuffer* to, AudioBuffer* from){
  for(int ch=0; ch<CHANNELS; ++ch)
    memcpy((float*)to->getSamples(ch), (float*)from->getSamples(ch), BLOCKSIZE*sizeof(float));
}
static bool sameBits(AudioBuffer* a, AudioBuffer* b){
  for(int ch=0; ch<CHANNELS; ++ch)
    if(memcmp((float*)a->getSamples(ch), (float*)b->getSamples(ch), BLOCKSIZE*sizeof(float)) != 0)
      return false;
  return true;
}

int main(){
  memset(&programVector, 0, sizeof(programVector));
  programVector.parameters = hardware;
  programVector.parameters_size = 20;
  programVector.hardware_version = OWL_PEDAL_HARDWARE;
  programVector.checksum = PROGRAM_VECTOR_CHECKSUM_V13;
  programVector.audio_blocksize = BLOCKSIZE;
  programVector.audio_samplingrate = 48000;

#ifdef TEST_EQUAL
  /* two patches chained in the composition give what the same two patches give one after the other */
  AudioBuffer* chained = AudioBuffer::create(CHANNELS, BLOCKSIZE);
  AudioBuffer* middle = AudioBuffer::create(CHANNELS, BLOCKSIZE);
  AudioBuffer* sequential = AudioBuffer::create(CHANNELS, BLOCKSIZE);
  Patch* host = new CompositionPatch();
  CHECK(hardwareWrites == 0); // the boxes' default values stay inside the composition
  Patch* first = new SoftClipFx();   // the same patches on their own, reading the hardware
  Patch* second = new OnePoleFx();
  int different = 0;
  float peak = 0;
  for(int block=0; block<BLOCKS; ++block){
    moveHardware(block);
    globalProcessor.setParameterValues(hardware);
    fillInput(chained, block);
    copyBuffer(middle, chained);
    host->processAudio(*chained);
    first->processAudio(*middle);
    copyBuffer(sequential, middle);
    second->processAudio(*sequential);
    if(!sameBits(chained, sequential))
      ++different;
    for(int i=0; i<BLOCKSIZE; ++i)
      peak = fmaxf(peak, fabsf(((float*)chained->getSamples(0))[i]));
  }
  CHECK(different == 0);
  CHECK(peak > 0.05f && peak < 1.0f); // the output is not silence, and the fx did change it
  printf("%d of %d blocks differ, peak %.3f\n", different, BLOCKS, peak);
  delete host; delete first; delete second;
#endif

#ifdef TEST_PROBE
  /* every box is given the very buffer the host was given: nothing is copied between boxes */
  AudioBuffer* buffer = AudioBuffer::create(CHANNELS, BLOCKSIZE);
  Patch* host = new CompositionPatch();
  for(int block=0; block<BLOCKS; ++block){
    moveHardware(block);
    fillInput(buffer, block);
    host->processAudio(*buffer);
    CHECK(probeRecord.buffer == buffer);
    for(int ch=0; ch<CHANNELS; ++ch)
      CHECK(probeRecord.samples[ch] == (float*)buffer->getSamples(ch));
  }
  CHECK(probeRecord.calls == BLOCKS);
  delete host;
#endif

#ifdef TEST_TWIN
  /* two boxes of one patch class, each with its own parameter */
  AudioBuffer* buffer = AudioBuffer::create(CHANNELS, BLOCKSIZE);
  AudioBuffer* expected = AudioBuffer::create(CHANNELS, BLOCKSIZE);
  Patch* host = new CompositionPatch();
  hardware[PARAMETER_A] = 1024; // 0.25: the first box's drive is 0.25, the second's (0.25*2+1)/4
  fillInput(buffer, 0);
  copyBuffer(expected, buffer);
  host->processAudio(*buffer);
  float d1 = 1.0f + 8.0f*0.25f, d2 = 1.0f + 8.0f*0.375f;
  for(int ch=0; ch<CHANNELS; ++ch){
    float* x = expected->getSamples(ch);
    for(int i=0; i<BLOCKSIZE; ++i){
      float y = x[i]*d1; y = y/(1.0f+fabsf(y));
      y = y*d2; x[i] = y/(1.0f+fabsf(y));
    }
  }
  for(int ch=0; ch<CHANNELS; ++ch)
    for(int i=0; i<BLOCKSIZE; ++i)
      CHECK(fabsf(((float*)buffer->getSamples(ch))[i] - ((float*)expected->getSamples(ch))[i]) < 1e-5f);
  delete host;
#endif

#if defined(TEST_FAUST_MIXED) || defined(TEST_FAUST_PAIR) || defined(TEST_FAUST_TWIN)
  /* Faust boxes give what the same arithmetic gives: a gain is a multiplication, and the soft limiter
     is tanh(x*(1+4*drive)). Hardware A drives the first gain, B the clip's drive, the limiter's drive or the
     second gain. */
  AudioBuffer* buffer = AudioBuffer::create(CHANNELS, BLOCKSIZE);
  AudioBuffer* expected = AudioBuffer::create(CHANNELS, BLOCKSIZE);
  Patch* host = new CompositionPatch();
  CHECK(hardwareWrites == 0);
#ifdef TEST_FAUST_MIXED
  Patch* clip = new SoftClipFx(); // the C++ box on its own, reading the hardware
#endif
  float peak = 0, worst = 0;
  for(int block=0; block<BLOCKS; ++block){
    moveHardware(block);
    globalProcessor.setParameterValues(hardware);
    float a = hardware[PARAMETER_A]/4096.0f, b = hardware[PARAMETER_B]/4096.0f;
    fillInput(buffer, block);
    copyBuffer(expected, buffer);
    host->processAudio(*buffer);
#ifdef TEST_FAUST_MIXED
    clip->processAudio(*expected);
#endif
    for(int ch=0; ch<CHANNELS; ++ch){
      float* x = expected->getSamples(ch);
      for(int i=0; i<BLOCKSIZE; ++i){
#ifdef TEST_FAUST_MIXED
        x[i] = x[i]*a;
#endif
#ifdef TEST_FAUST_PAIR
        x[i] = tanhf(x[i]*a*(1.0f+4.0f*b));
#endif
#ifdef TEST_FAUST_TWIN
        x[i] = x[i]*a*b;
#endif
      }
    }
    for(int ch=0; ch<CHANNELS; ++ch)
      for(int i=0; i<BLOCKSIZE; ++i){
        float y = ((float*)buffer->getSamples(ch))[i];
        worst = fmaxf(worst, fabsf(y - ((float*)expected->getSamples(ch))[i]));
        peak = fmaxf(peak, fabsf(y));
      }
  }
  CHECK(worst < 1e-5f);
  CHECK(peak > 0.02f); // not silence
  printf("largest difference %g, peak %.3f\n", worst, peak);
  delete host;
#endif

  printf(failures ? "FAILED\n" : "PASSED\n");
  return failures ? 1 : 0;
}

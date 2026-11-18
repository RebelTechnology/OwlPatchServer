// SYNTHETIC test fixture, not a library patch. See test/fixtures/synthetic/README.md.
#include "maximilian.h"

maxiOsc saw;
double frequency = 220;

void setup(){
}

void play(double *output){
  output[0] = output[1] = saw.saw(frequency) * 0.2;
}

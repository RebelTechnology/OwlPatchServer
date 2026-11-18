// A minimal Maximilian patch for the compile matrix: a sine oscillator with one parameter.
// OwlProgram's MaximilianPatch.hpp includes this file inside the patch class, so it declares
// members and defines setup() and play().
maxiOsc osc;
maxiParam freq;

void setup(){
  freq.name = "Frequency";
  freq.minValue = 110.0;
  freq.maxValue = 880.0;
  freq.value = 440.0;
}

void play(float* output){
  output[0] = output[1] = osc.sinewave(freq) * 0.5;
}

// SYNTHETIC test fixture, not a library patch. See test/fixtures/synthetic/README.md.
#ifndef __Chorus_h__
#define __Chorus_h__

class Chorus {
public:
  void process(FloatArray samples, float rate, float depth){
    // A fixture: the body does not matter, only that the file is shown as the second tab.
    samples.multiply(1.0f - 0.5f * depth * rate);
  }
};

#endif // __Chorus_h__

#ifndef __GainCurve_h__
#define __GainCurve_h__

// 0..1 to a gain of 0..2, squared for a smoother taper.
static inline float gainCurve(float x){
  return 2.0f * x * x;
}

#endif // __GainCurve_h__

// A soft limiter on both channels, in place, with a drive in front of it. A different Faust class from FaustGain.
import("stdfaust.lib");
drive = hslider("drive[OWL:B]", 0.5, 0, 1, 0.01);
process = par(i, 2, *(1 + 4 * drive) : ma.tanh);

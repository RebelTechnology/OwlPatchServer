// SYNTHETIC test fixture, not a library patch. See test/fixtures/synthetic/README.md.
import("stdfaust.lib");
rate = hslider("Rate[OWL:A]", 4, 0.1, 20, 0.01);
depth = hslider("Depth[OWL:B]", 0.5, 0, 1, 0.01);
process = _ * (1 - depth * (0.5 + 0.5 * os.osc(rate)));

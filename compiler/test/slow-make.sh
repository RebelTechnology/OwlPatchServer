#!/bin/sh
# Stands in for make in the matrix's time-out case (compile-matrix.sh): never finishes, and leaves a
# child behind, so the check can see that a time-out kills the whole process group.
sleep 600 &
sleep 600

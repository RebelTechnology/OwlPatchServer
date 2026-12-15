import { MIN_PATCH_SLOT, MAX_PATCH_SLOT } from 'lib/openWareMidi';

export default function nextAvailableSlot(presets) {
	for (let i = MIN_PATCH_SLOT; i <= MAX_PATCH_SLOT; i++)
		if (!presets.find(p => p.slot === i)) return i;

	return undefined;
};

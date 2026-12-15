import { isPatchSlot, MIN_PATCH_SLOT, MAX_PATCH_SLOT } from 'lib/openWareMidi';

export default function askSlotsStore() {
	const r = window.prompt(`Enter a slot number from ${MIN_PATCH_SLOT} to ${MAX_PATCH_SLOT}`, this.props.owlState.nextAvailableSlot);

	const s = parseInt(r);

	if (!isPatchSlot(s)) {
		window.alert(`slot must be a number from ${MIN_PATCH_SLOT} to ${MAX_PATCH_SLOT}`);
		return;
	}

	const t = this.props.owlState.presets.find(p => p.slot === s);

	if (!t || (t && window.confirm(`Slot ${s} is already taken by '${t.name}'. Overwrite?`)))
		this.props.storePatchInDeviceSlot(this.props.patch, s);
};

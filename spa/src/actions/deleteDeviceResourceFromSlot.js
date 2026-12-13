import * as owl from 'lib/owlCmd';

export default function deleteDeviceResourceFromSlot(slot) {
  return (dispatch) => {
    dispatch({
      type: 'CLEAR_RESOURCE_LIST'
    });

    owl.deleteDeviceResourceFromSlot(slot);

    owl.waitForDevice().then(result => {
      if (!result.lost) owl.requestDeviceResources();
    });
  }
}

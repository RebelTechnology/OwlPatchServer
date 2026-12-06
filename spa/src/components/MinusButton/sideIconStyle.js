// The style of the small icon buttons that stand in a column beside the keyboard and beside the meter on the Play tab
// (the minus, the keyboard modes, the meter's displays), so the two columns look alike.

export const SIDE_COLUMN_STYLE = { display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'space-between', alignSelf: 'stretch' };

export const modeIconStyle = selected => ({
  width: 28,
  height: 28,
  padding: 2,
  lineHeight: 0,
  cursor: 'pointer',
  borderRadius: 4,
  border: selected ? '2px solid #e19758' : '1px solid #999',
  background: selected ? '#fbe9d9' : '#fff',
});

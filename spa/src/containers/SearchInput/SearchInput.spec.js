import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import sinon from 'sinon';
import { render, fireEvent, cleanup } from '@testing-library/react';
import configureStore from 'redux-mock-store';
import { Provider } from 'react-redux';
import { thunk } from 'redux-thunk';
import SearchInput, { SearchInput as SearchInputClass } from './SearchInput';

// Migrated from enzyme 2 (no React 18 support) to @testing-library/react; the assertions are the
// same. mount(<Provider>...)/find('input') becomes render(<Provider>...).container's <input>, the
// input's props become its DOM attributes, and simulate('change', e) becomes fireEvent.change.

// Some actions import `dispatch` from src/index.js, which renders the whole app; not wanted here.
vi.mock('../../index', () => ({ dispatch: () => {} }));

const middleware = [thunk];
const mockStore = configureStore(middleware);

afterEach(cleanup);

describe('SearchInput', () => {
  let store;

  beforeEach(()=>{
    const initialState = {
      patchListSearch: { searchTerm: 'oskillator' }
    };
    store = mockStore(initialState);
    store.dispatch = sinon.spy();
  });

  const renderInput = () => render(
    <Provider store={store}>
      <SearchInput />
    </Provider>
  );

  it('can be imported', () => {
    expect(SearchInput).to.exist;
  });

  it('is a constructor function', () => {
    // The default export is the connected component (a react-redux wrapper object under
    // react-redux 9, not a plain function); the underlying component is the named class export.
    expect(SearchInputClass).to.be.a('function');
  });

  it('renders a text input field', () => {
    const { container } = renderInput();
    expect(container.querySelector('input').type).to.equal('text');
  });

  it('renders the correct value from the store in the input', () => {
    const { container } = renderInput();
    expect(container.querySelector('input').value).to.equal('oskillator');
  });

  it('onChangeHandler results in correct action being sent', () => {
    const { container } = renderInput();
    const action = {
      type: 'SET_PATCHLIST_SEARCH_TERM',
      searchTerm: 'hummus'
    };
    fireEvent.change(container.querySelector('input'), {target: { value: 'hummus'}});
    expect(store.dispatch.calledWith(action)).to.be.true;
  });

});

import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import sinon from 'sinon';
import { render, fireEvent, cleanup } from '@testing-library/react';
import { CompilationTypeSelector } from 'components';

// Migrated from enzyme 2 (no React 18 support) to @testing-library/react; the assertions are the
// same. enzyme's mount(...).find(sel) becomes render(...).container.querySelector(All)(sel), a
// component's props become the rendered DOM (the <select>'s value, the <option> values), and
// wrapper.setProps(...) becomes rerender(<Component ...newProps/>). simulate('change', e) becomes
// fireEvent.change(el, e). Each test renders its own tree (testing-library unmounts after each),
// rather than sharing one mounted wrapper as enzyme did.
afterEach(cleanup);

const mockMainFile = {name: "fakefile.hpp", path: "fakefile.hpp", type: "gitHub", mainFile: true, timeStamp: 1475156840382};
const renderDefault = (onChange) => render(
  <CompilationTypeSelector
    mainSourceFile={mockMainFile}
    compilationType="pd"
    onCompilationTypeChange={ onChange || sinon.spy() }/>
);

describe('CompilationTypeSelector', () => {

  it('can be imported from components', () => {
    expect(CompilationTypeSelector).to.exist;
  });

  it('is a constructor function', () => {
    expect(CompilationTypeSelector).to.be.a('function');
  });

  it('renders a fieldset', () => {
    const { container } = renderDefault();
    expect(container.querySelectorAll('fieldset')).to.have.length(1);
  });

  it('renders a select dropdown', () => {
    const { container } = renderDefault();
    expect(container.querySelectorAll('select')).to.have.length(1);
  });

  it('renders an option for each compilation type', () => {
    const { container } = renderDefault();
    const options = [...container.querySelectorAll('option')];
    expect(options.map(o => o.value)).to.deep.equal(['cpp', 'pd', 'heavy', 'faust', 'gen', 'maximilian', 'soul', 'pdlang']);
  });

  it('offers pdlang, which has no device build, and says so when it is selected', () => {
    const { container, rerender } = renderDefault();
    expect(container.querySelector('.no-device-build')).to.equal(null);
    rerender(<CompilationTypeSelector compilationType="pdlang" onCompilationTypeChange={ sinon.spy() }/>);
    expect(container.querySelector('select').value).to.equal('pdlang');
    expect(container.querySelector('.no-device-build').textContent).to.contain('no device build');
  });

  it('tells which types have a device build', () => {
    expect(CompilationTypeSelector.hasDeviceBuild('pdlang')).to.be.false;
    expect(CompilationTypeSelector.hasDeviceBuild('PDLANG')).to.be.false;
    ['cpp', 'pd', 'heavy', 'faust', 'gen', 'maximilian', 'soul', undefined].forEach(type => {
      expect(CompilationTypeSelector.hasDeviceBuild(type), String(type)).to.be.true;
    });
  });

  it('never infers pdlang from a file name: a .pd main file is pd (Heavy)', () => {
    const onCompilationTypeChange = sinon.spy();
    render(
      <CompilationTypeSelector onCompilationTypeChange={ onCompilationTypeChange }
        mainSourceFile={ {name: 'Main.pd', path: 'Main.pd', mainFile: true, timeStamp: 1} } />
    );
    expect(onCompilationTypeChange.calledWith('pd')).to.be.true;
  });

  it('selects the correct option onload', () => {
    const { container } = renderDefault();
    expect(container.querySelector('select').value).to.equal('pd');
  });

  it('onChangeHandler is called with correct value on select val change', () => {
    let onCompilationTypeChange = sinon.spy();
    const { container } = render(
      <CompilationTypeSelector
        compilationType="pd"
        onCompilationTypeChange={ onCompilationTypeChange }/>
    );
    const select = container.querySelector('select');
    fireEvent.change(select, {target: { value: 'gen'}});
    expect(onCompilationTypeChange.calledOnce).to.be.true;
    expect(onCompilationTypeChange.calledWith('gen')).to.be.true;
  });


  // The type is inferred from the main file's extension when no type is set yet (on mount), or
  // when the type is still the default 'cpp' and a main file is chosen (on update). A type the
  // user has chosen is never overridden.
  describe('infers the compilation type from the main file name', () => {
    const mainFile = name => ({name, path: name, type: "gitHub", mainFile: true, timeStamp: 1475156840382});
    const cases = [
      ['fakefile.pd', 'pd'], ['fakefile.dsp', 'faust'], ['fakefile.gendsp', 'gen'],
      ['fakefile.soul', 'soul'], ['fakefile.hpp', 'cpp'], ['fakefile', 'cpp'],
    ];

    cases.forEach(([fileName, expected]) => {
      it(`on mount without a type: ${fileName} gives '${expected}'`, () => {
        const onCompilationTypeChange = sinon.spy();
        render(
          <CompilationTypeSelector
            onCompilationTypeChange={ onCompilationTypeChange }
            mainSourceFile={ mainFile(fileName) } />
        );
        expect(onCompilationTypeChange.calledOnce).to.be.true;
        expect(onCompilationTypeChange.calledWith(expected)).to.be.true;
      });
    });

    it('when a main file is chosen while the type is the default cpp', () => {
      const onCompilationTypeChange = sinon.spy();
      const { rerender } = render(
        <CompilationTypeSelector compilationType="cpp" onCompilationTypeChange={ onCompilationTypeChange } />
      );
      expect(onCompilationTypeChange.called).to.be.false;
      rerender(
        <CompilationTypeSelector compilationType="cpp" onCompilationTypeChange={ onCompilationTypeChange }
          mainSourceFile={ mainFile('fakefile.dsp') } />
      );
      expect(onCompilationTypeChange.calledOnce).to.be.true;
      expect(onCompilationTypeChange.calledWith('faust')).to.be.true;
    });

    it('never overrides a type that is already set', () => {
      const onCompilationTypeChange = sinon.spy();
      const { rerender } = render(
        <CompilationTypeSelector compilationType="pd" onCompilationTypeChange={ onCompilationTypeChange }
          mainSourceFile={ mainFile('fakefile.dsp') } />
      );
      rerender(
        <CompilationTypeSelector compilationType="pd" onCompilationTypeChange={ onCompilationTypeChange }
          mainSourceFile={ mainFile('other.gendsp') } />
      );
      expect(onCompilationTypeChange.called).to.be.false;
    });
  });

});

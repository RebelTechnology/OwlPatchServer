import React from 'react';
import { describe, it, expect } from 'vitest';
import sinon from 'sinon';
import { mount, shallow } from 'enzyme';
import { CompilationTypeSelector } from 'components';

describe('CompilationTypeSelector', () => {
  const compilationType = 'pd';
  const onCompilationTypeChange = sinon.spy();
  const mockMainFile = {name: "fakefile.hpp", path: "fakefile.hpp", type: "gitHub", mainFile: true, timeStamp: 1475156840382};
  let wrapper = mount(
    <CompilationTypeSelector
      mainSourceFile={mockMainFile}
      compilationType={ compilationType }
      onCompilationTypeChange={ onCompilationTypeChange }/>
  );

  it('can be imported from components', () => {
    expect(CompilationTypeSelector).to.exist;
  });

  it('is a constructor function', () => {
    expect(CompilationTypeSelector).to.be.a('function');
  });

  it('renders a fieldset', () => {
    const fieldset = wrapper.find('fieldset');
    expect(fieldset).to.have.length(1);
  });

  it('renders a select dropdown', () => {
    const fieldset = wrapper.find('select');
    expect(fieldset).to.have.length(1);
  });

  it('renders an option for each compilation type', () => {
    const options = wrapper.find('option');
    expect(options.map(o => o.props().value)).to.deep.equal(['cpp', 'pd', 'heavy', 'faust', 'gen', 'maximilian', 'soul']);
  });

  it('selects the correct option onload', () => {
    const select = wrapper.find('select');
    expect(select.props().value).to.equal('pd');
  });

  it('onChangeHandler is called with correct value on select val change', () => {
    let onCompilationTypeChange = sinon.spy();
    let wrapper = mount(
      <CompilationTypeSelector
        compilationType={ compilationType }
        onCompilationTypeChange={ onCompilationTypeChange }/>
    );
    const mockEvent = {target: { value: 'gen'}};
    const select = wrapper.find('select');
    select.simulate('change', mockEvent);
    expect(onCompilationTypeChange.calledOnce).to.be.true;
    expect(onCompilationTypeChange.calledWith(mockEvent.target.value)).to.be.true;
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
        mount(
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
      const wrapper = mount(
        <CompilationTypeSelector compilationType="cpp" onCompilationTypeChange={ onCompilationTypeChange } />
      );
      expect(onCompilationTypeChange.called).to.be.false;
      wrapper.setProps({ mainSourceFile: mainFile('fakefile.dsp') });
      expect(onCompilationTypeChange.calledOnce).to.be.true;
      expect(onCompilationTypeChange.calledWith('faust')).to.be.true;
    });

    it('never overrides a type that is already set', () => {
      const onCompilationTypeChange = sinon.spy();
      const wrapper = mount(
        <CompilationTypeSelector compilationType="pd" onCompilationTypeChange={ onCompilationTypeChange }
          mainSourceFile={ mainFile('fakefile.dsp') } />
      );
      wrapper.setProps({ mainSourceFile: mainFile('other.gendsp') });
      expect(onCompilationTypeChange.called).to.be.false;
    });
  });

});

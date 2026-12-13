import React from 'react';

export const Svg = ({ children, ...props }) => React.createElement('svg', props, children);
export const Path = (props) => React.createElement('path', props);
export const Circle = (props) => React.createElement('circle', props);
export const Ellipse = (props) => React.createElement('ellipse', props);
export const Rect = (props) => React.createElement('rect', props);
export const Defs = (props) => React.createElement('defs', props);
export const LinearGradient = (props) => React.createElement('linearGradient', props);
export const Stop = (props) => React.createElement('stop', props);
export default Svg;

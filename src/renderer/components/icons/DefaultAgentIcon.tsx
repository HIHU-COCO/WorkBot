import React from 'react';

interface DefaultAgentIconProps {
  className?: string;
  size?: number;
}

const DefaultAgentIcon: React.FC<DefaultAgentIconProps> = ({ className, size }) => (
  <img
    src={size && size > 32 ? 'logo.png' : 'workbot-32.png'}
    alt=""
    aria-hidden="true"
    draggable={false}
    className={className}
    width={size ?? 32}
    height={size ?? 32}
  />
);

export default DefaultAgentIcon;

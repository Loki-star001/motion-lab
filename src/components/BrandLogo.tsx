interface BrandLogoProps {
  size?: number;
}

export function BrandLogo({ size = 22 }: BrandLogoProps) {
  return (
    <img
      src="/motion-lab.svg"
      width={size}
      height={size}
      className="ml-brand-logo"
      alt=""
    />
  );
}

import { Leaf } from "lucide-react";
export function Brand() {
  return (
    <div className="brand">
      <span>
        <Leaf size={24} />
      </span>
      <span className="brand-name">
        Chat Connection<span className="brand-dot">.</span>
      </span>
    </div>
  );
}

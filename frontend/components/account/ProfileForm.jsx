"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";
import { updateProfile } from "@/actions/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function ProfileForm({ user }) {
  const router = useRouter();
  const [version, setVersion] = useState(0);
  const [state, action, isPending] = useActionState(updateProfile, null);

  useEffect(() => {
    if (state?.success) {
      toast.success(state.message);
      setVersion((v) => v + 1);
      router.refresh();
    } else if (state?.success === false) {
      toast.error(state.message);
    }
  }, [state, router]);

  return (
    <form key={version} action={action} className="space-y-5">
      <div className="space-y-1.5">
        <Label htmlFor="name">Display Name</Label>
        <Input id="name" name="name" defaultValue={user?.name || ""} />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="bio">Bio</Label>
        <textarea
          id="bio"
          name="bio"
          rows={3}
          defaultValue={user?.bio || ""}
          className="h-auto w-full min-w-0 rounded-topos-2 border border-input bg-transparent px-2.5 py-2 text-xs transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed resize-none"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <Label htmlFor="location">Location</Label>
          <Input
            id="location"
            name="location"
            defaultValue={user?.location || ""}
            placeholder="City, Country"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="website">Website</Label>
          <Input
            id="website"
            name="website"
            defaultValue={user?.website || ""}
            placeholder="https://"
          />
        </div>
      </div>

      <Button type="submit" disabled={isPending}>
        {isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
        {isPending ? "Saving..." : "Save Changes"}
      </Button>
    </form>
  );
}

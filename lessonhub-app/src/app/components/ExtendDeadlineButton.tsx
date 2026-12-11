// file: src/app/components/ExtendDeadlineButton.tsx
'use client';

import { useState } from 'react';
import { extendDeadline } from '@/actions/lessonMutations';
import { Button } from '@/components/ui/button';
import { Clock } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ConfirmDialog';

interface ExtendDeadlineButtonProps {
  assignmentId: string;
}

export default function ExtendDeadlineButton({ assignmentId }: ExtendDeadlineButtonProps) {
  const [isLoading, setIsLoading] = useState(false);
  const [isDialogOpen, setIsDialogOpen] = useState(false);

  const handleConfirm = async () => {
    setIsLoading(true);
    const result = await extendDeadline(assignmentId);
    if (result.success) {
      toast.success('Deadline extended successfully and 200 points were deducted from the student.');
    } else {
      toast.error(result.error || 'An unknown error occurred.');
    }
    setIsDialogOpen(false);
    setIsLoading(false);
  };

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => setIsDialogOpen(true)}
        disabled={isLoading}
      >
        <Clock className="mr-2 h-4 w-4" />
        {isLoading ? 'Extending...' : 'Extend (-200 pts)'}
      </Button>
      <ConfirmDialog
        open={isDialogOpen}
        onOpenChange={setIsDialogOpen}
        title="Extend deadline?"
        description="Adds 48 hours to the current deadline and deducts 200 points from the student. Only one extension is allowed."
        confirmLabel="Extend for -200 pts"
        pendingLabel="Extending..."
        confirmVariant="default"
        isConfirming={isLoading}
        onConfirm={handleConfirm}
      />
    </>
  );
}

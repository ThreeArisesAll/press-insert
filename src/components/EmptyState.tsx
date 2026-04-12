import React from 'react';
import { Plus, Clipboard, Folder } from './icons';

export type EmptyStateType = 'no-libraries' | 'no-contents';

export interface EmptyStateProps {
  type: EmptyStateType;
  onCreateLibrary?: () => void;
  onCreateContent?: () => void;
}

/**
 * EmptyState Component
 * Displays empty state prompts to guide users to create content
 */
export const EmptyState: React.FC<EmptyStateProps> = ({
  type,
  onCreateLibrary,
  onCreateContent,
}) => {
  const renderNoLibraries = () => (
    <div className="flex flex-col items-center justify-center p-12 text-center">
      <div className="w-24 h-24 rounded-full bg-secondary flex items-center justify-center mb-6">
        <Folder className="w-12 h-12 text-foreground" />
      </div>
      <h3 className="text-xl font-semibold text-foreground mb-2">
        No Custom Libraries Yet
      </h3>
      <p className="text-foreground-variant mb-6 max-w-xs">
        Create a custom library to organize your content. You can create multiple libraries for different scenarios.
      </p>
      {onCreateLibrary && (
        <button
          onClick={onCreateLibrary}
          className="flex items-center gap-1.5 px-4 py-3 bg-secondary text-foreground rounded-xl hover:bg-tertiary transition-colors duration-200 perfect-flat font-semibold"
        >
          <Plus className="w-4 h-4" />
          Create Library
        </button>
      )}
    </div>
  );

  const renderNoContents = () => (
    <div className="flex flex-col items-center justify-center p-12 text-center">
      <div className="w-24 h-24 rounded-full bg-secondary flex items-center justify-center mb-6">
        <Clipboard className="w-12 h-12 text-foreground" />
      </div>
      <h3 className="text-xl font-semibold text-foreground mb-2">
        This Library is Empty
      </h3>
      <p className="text-foreground-variant mb-6 max-w-xs">
        Add some content to this library, such as text, images, videos, or audio. You can edit and delete them at any time.
      </p>
      {onCreateContent && (
        <button
          onClick={onCreateContent}
          className="flex items-center gap-1.5 px-4 py-3 bg-secondary text-foreground rounded-xl hover:bg-tertiary transition-colors duration-200 perfect-flat font-semibold"
        >
          <Plus className="w-4 h-4" />
          Add Content
        </button>
      )}
    </div>
  );

  switch (type) {
    case 'no-libraries':
      return renderNoLibraries();
    case 'no-contents':
      return renderNoContents();
    default:
      return null;
  }
};

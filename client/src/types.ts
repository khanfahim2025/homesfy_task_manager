export type Role = 'super_admin' | 'admin' | 'manager' | 'member';
export type Team = 'tech' | 'digital' | 'creative' | 'finance';

/** Finance Team repeat rule. days: 0 = Sunday … 6 = Saturday. */
export type Recurrence =
  | { freq: 'daily' }
  | { freq: 'weekly'; days: number[] }
  | { freq: 'monthly'; day: number };
export type TaskStatus = 'new' | 'assigned' | 'accepted' | 'in_progress' | 'done' | 'closed';
export type TaskPriority = 'low' | 'medium' | 'high';
export type TaskCategory = 'general' | 'mis' | 'website_development' | 'creative' | 'content_creation';
export type AttachmentType = 'image' | 'document' | 'link' | 'video' | 'archive';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  team: Team;
  avatarUrl?: string | null;
  isActive?: boolean;
  createdAt?: string;
  /** Finance Team: observers added by default when this person is the assignee. */
  defaultObserverIds?: string[];
}

export interface UserRef {
  id: string;
  name: string;
  email?: string;
  avatarUrl?: string | null;
}

export interface Project {
  id: string;
  name: string;
  description: string | null;
  primaryDomain: string | null;
  projectCode: string | null;
  createdAt: string;
  creator?: { id: string; name: string };
  _count?: { tasks: number };
}

export interface Comment {
  id: string;
  body: string;
  createdAt: string;
  author: UserRef;
  attachments?: Attachment[];
}

export interface Attachment {
  id: string;
  type: AttachmentType;
  fileName: string | null;
  fileUrl: string;
  mimeType: string | null;
  createdAt: string;
  uploadedBy?: { id: string; name: string };
}

export interface Task {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  category: TaskCategory;
  team: Team;
  effortPoints: number;
  dueDate: string | null;
  completedAt: string | null;
  closedAt: string | null;
  projectId: string;
  assigneeId: string | null;
  creatorId: string;
  /** Who made the latest change. */
  updatedById?: string | null;
  updatedBy?: { id: string; name: string } | null;
  domainName: string | null;
  templateUrl: string | null;
  docFileLink: string | null;
  locationIframe: string | null;
  gtmHead: string | null;
  gtmBody: string | null;
  contentText: string | null;
  contentUrls: string | null;
  recurrence?: Recurrence | null;
  /** Set on copies made by a repeat rule. */
  recurrenceParentId?: string | null;
  createdAt: string;
  updatedAt: string;
  project?: Project | null;
  assignee?: UserRef | null;
  assignees?: UserRef[];
  observers?: UserRef[];
  participants?: UserRef[];
  creator?: UserRef;
  comments?: Comment[];
  /** Only on the task list: the newest comment. */
  lastComment?: { body: string; authorId: string; author: { name: string } } | null;
  attachments?: Attachment[];
  _count?: { comments: number; attachments: number };
}

export interface TaskInput {
  title: string;
  description?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  category?: TaskCategory;
  team?: Team;
  effortPoints?: number;
  dueDate?: string | null;
  projectId?: string | null;
  assigneeId?: string | null;
  assigneeIds?: string[];
  observerIds?: string[];
  participantIds?: string[];
  domainName?: string;
  templateUrl?: string;
  docFileLink?: string;
  locationIframe?: string;
  gtmHead?: string;
  gtmBody?: string;
  contentText?: string;
  contentUrls?: string;
  recurrence?: Recurrence | null;
}

export interface AppConfig {
  allowedEmailDomain: string | null;
}

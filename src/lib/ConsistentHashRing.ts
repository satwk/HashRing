/**
 * 32-bit FNV-1a hash function followed by a MurmurHash3 32-bit finalizer (fmix32).
 * This guarantees a strong avalanche effect, scrambling hashes thoroughly
 * even for strings with very small differences (such as sequential virtual node names).
 */
export function hashString(str: string): number {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    // Math.imul performs 32-bit integer multiplication, maintaining performance and correctness
    hash = Math.imul(hash, 16777619);
  }
  
  // MurmurHash3 32-bit finalizer (fmix32) to ensure the avalanche effect
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  
  return hash >>> 0;
}

export interface HashRingNode {
  hash: number;
  serverId: string;
  nodeName: string;
}

/**
 * Consistent Hash Ring implementation.
 * Uses a dynamically sorted array of virtual nodes and a custom binary search algorithm.
 */
export class ConsistentHashRing {
  // Strictly sorted array of virtual nodes: sorted ascending by the 'hash' property
  public ring: HashRingNode[] = [];
  // Set containing active physical server IDs
  public servers: Set<string> = new Set();
  // Map of physical server to its virtual node count
  public virtualNodesCount: Map<string, number> = new Map();

  /**
   * Adds a new physical server to the hash ring.
   * Generates V virtual nodes, hashes them, sorts them, and merges them into the ring.
   * 
   * Complexity: O(V log V + N) where V is virtualNodes and N is current ring size.
   * This is highly efficient and matches O(V log(S * V) + N) complexity targets
   * by avoiding sorting the entire ring from scratch.
   * 
   * @param serverId The unique identifier of the server.
   * @param virtualNodes The number of virtual nodes to map for this server. Default is 150.
   */
  public addServer(serverId: string, virtualNodes: number = 150): void {
    if (this.servers.has(serverId)) {
      // If server already exists, we do nothing or could overwrite. Let's do nothing to avoid redundancy.
      return;
    }

    this.servers.add(serverId);
    this.virtualNodesCount.set(serverId, virtualNodes);

    // 1. Generate virtual nodes for this server
    const newVirtualNodes: HashRingNode[] = [];
    for (let i = 0; i < virtualNodes; i++) {
      // Unique name for each virtual node, e.g., "Server_A#42"
      const nodeName = `${serverId}#${i}`;
      const hash = hashString(nodeName);
      newVirtualNodes.push({ hash, serverId, nodeName });
    }

    // 2. Sort the V new virtual nodes: O(V log V)
    newVirtualNodes.sort((a, b) => a.hash - b.hash);

    // 3. Merge the new sorted array with the existing sorted ring: O(N + V)
    this.ring = this.mergeSortedRings(this.ring, newVirtualNodes);
  }

  /**
   * Removes a physical server and all its virtual nodes from the hash ring.
   * 
   * Complexity: O(N) where N is the current ring size (single filtering pass).
   * 
   * @param serverId The unique identifier of the server to remove.
   */
  public removeServer(serverId: string): void {
    if (!this.servers.has(serverId)) {
      return;
    }

    this.servers.delete(serverId);
    this.virtualNodesCount.delete(serverId);

    // Filter out all entries where the serverId matches
    this.ring = this.ring.filter(node => node.serverId !== serverId);
  }

  /**
   * Routes a key to its designated server on the ring.
   * 
   * Complexity: O(log N) where N is the ring size (strict binary search lookup).
   * 
   * @param key The request key to route.
   * @returns The server ID string of the assigned server.
   */
  public getServer(key: string): string {
    if (this.ring.length === 0) {
      throw new Error("Hash ring is empty. Cannot route key.");
    }

    const keyHash = hashString(key);

    // Custom Binary Search (upper_bound)
    // Find the first node whose hash is >= keyHash in O(log N) time.
    let low = 0;
    let high = this.ring.length - 1;
    let targetIndex = 0; 
    
    // Wraparound logic default:
    // If the loop completes without finding any node with hash >= keyHash,
    // keyHash is greater than the largest hash in the ring.
    // In that case, we wrap around the ring to index 0.
    // By initializing targetIndex to 0, we handle this edge case automatically!
    
    while (low <= high) {
      const mid = (low + high) >>> 1;
      
      if (this.ring[mid].hash >= keyHash) {
        // This node satisfies the condition. We record it as a potential match
        // and keep searching to the left (smaller indices) for the FIRST node >= keyHash.
        targetIndex = mid;
        high = mid - 1;
      } else {
        // This node's hash is too small, search the right half.
        low = mid + 1;
      }
    }

    return this.ring[targetIndex].serverId;
  }

  /**
   * Routes a key and returns complete metadata details (hash, index, nodeName) of the routing.
   * Used for visualizer topology drawing.
   * 
   * Complexity: O(log N) where N is the ring size.
   */
  public getServerDetails(key: string): { serverId: string; hash: number; nodeName: string; index: number } {
    if (this.ring.length === 0) {
      throw new Error("Hash ring is empty. Cannot route key.");
    }

    const keyHash = hashString(key);

    let low = 0;
    let high = this.ring.length - 1;
    let targetIndex = 0; 
    
    while (low <= high) {
      const mid = (low + high) >>> 1;
      
      if (this.ring[mid].hash >= keyHash) {
        targetIndex = mid;
        high = mid - 1;
      } else {
        low = mid + 1;
      }
    }

    const matchedNode = this.ring[targetIndex];
    return {
      serverId: matchedNode.serverId,
      hash: keyHash,
      nodeName: matchedNode.nodeName,
      index: targetIndex
    };
  }

  /**
   * Merges two sorted HashRingNode arrays into a single sorted array.
   * Standard O(N + M) merge step from Merge Sort.
   */
  private mergeSortedRings(arr1: HashRingNode[], arr2: HashRingNode[]): HashRingNode[] {
    const merged: HashRingNode[] = [];
    let i = 0;
    let j = 0;

    while (i < arr1.length && j < arr2.length) {
      if (arr1[i].hash <= arr2[j].hash) {
        merged.push(arr1[i]);
        i++;
      } else {
        merged.push(arr2[j]);
        j++;
      }
    }

    // Append remaining elements
    while (i < arr1.length) {
      merged.push(arr1[i]);
      i++;
    }
    while (j < arr2.length) {
      merged.push(arr2[j]);
      j++;
    }

    return merged;
  }
}

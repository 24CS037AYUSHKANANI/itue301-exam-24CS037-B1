const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api/v1';

async function apiRequest(endpoint, options = {}, token = null) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(`${API_BASE_URL}${endpoint}`, {
    ...options,
    headers,
  });

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    const error = new Error(data?.message || 'Request failed');
    error.status = response.status;
    error.data = data;
    throw error;
  }

  return data;
}

export function loginUser(credentials) {
  return apiRequest('/auth/login', {
    method: 'POST',
    body: JSON.stringify(credentials),
  });
}

export function registerUser(userData) {
  return apiRequest('/auth/register', {
    method: 'POST',
    body: JSON.stringify(userData),
  });
}

export function getHubs() {
  return apiRequest('/hubs', { method: 'GET' });
}

export function toggleHubOperational(hubId, token) {
  return apiRequest(`/hubs/${hubId}`, { method: 'PATCH' }, token);
}

export function bookParcel(parcelData, token) {
  return apiRequest(
    '/parcels',
    {
      method: 'POST',
      body: JSON.stringify(parcelData),
    },
    token
  );
}

export function getMyParcels(token) {
  return apiRequest('/parcels/my', { method: 'GET' }, token);
}

export function getAllParcels(token) {
  return apiRequest('/parcels', { method: 'GET' }, token);
}

export function cancelParcel(parcelId, token) {
  return apiRequest(`/parcels/${parcelId}/cancel`, { method: 'PATCH' }, token);
}

export function updateParcelStatus(parcelId, status, token) {
  return apiRequest(
    `/parcels/${parcelId}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    },
    token
  );
}

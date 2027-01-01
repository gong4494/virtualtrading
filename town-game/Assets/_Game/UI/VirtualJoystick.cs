using UnityEngine;
using UnityEngine.EventSystems;

namespace TownGame
{
    /// <summary>虚拟摇杆。挂在底盘图片上，handle 是中间的圆钮。</summary>
    public class VirtualJoystick : MonoBehaviour, IPointerDownHandler, IDragHandler, IPointerUpHandler, IInitializePotentialDragHandler
    {
        public RectTransform handle;
        [Range(0f, 0.5f)] public float deadZone = 0.12f;

        int pointerId;
        bool active;

        public Vector2 Value { get; private set; }

        public void OnInitializePotentialDrag(PointerEventData e) => e.useDragThreshold = false;

        public void OnPointerDown(PointerEventData e)
        {
            if (active) return;
            active = true;
            pointerId = e.pointerId;
            Track(e);
        }

        public void OnDrag(PointerEventData e)
        {
            if (active && e.pointerId == pointerId) Track(e);
        }

        public void OnPointerUp(PointerEventData e)
        {
            if (active && e.pointerId == pointerId) Release();
        }

        void OnDisable() => Release();

        void Track(PointerEventData e)
        {
            var rect = (RectTransform)transform;
            if (!RectTransformUtility.ScreenPointToLocalPointInRectangle(rect, e.position, e.pressEventCamera, out Vector2 local))
                return;
            float radius = rect.rect.width * 0.5f;
            Vector2 raw = Vector2.ClampMagnitude((local - rect.rect.center) / radius, 1f);
            handle.anchoredPosition = raw * radius;
            float amount = Mathf.InverseLerp(deadZone, 1f, raw.magnitude);
            Value = raw.normalized * amount;
        }

        void Release()
        {
            active = false;
            Value = Vector2.zero;
            if (handle != null) handle.anchoredPosition = Vector2.zero;
        }
    }
}
